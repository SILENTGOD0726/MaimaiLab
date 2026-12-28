# 架构说明

更新日期：**2026-12-28**（v0.1.3-preview）

## 1. 分层

```text
React UI (src/pages, src/components)
        ↓ invoke（camelCase 参数） / 浏览器预览切换
src/services/api.ts（桌面 invoke / webStore 适配；divingfishReport.ts 格式化水鱼报告）
        ↓
Tauri Commands (commands.rs + lib.rs 注册的 divingfish.rs 五个命令)
        ↓
db.rs（版本化迁移、事务、备份、分组、LXNS 与 Diving-Fish 同步状态机）
        ├── domain/rating.rs（评分、最佳谱面去重、B50）
        ├── import_export/parse.rs（字段别名与规范化）
        ├── providers/mod.rs（LXNS HTTP 客户端，reqwest rustls）
        └── divingfish.rs（OAuth 发现/PKCE/回环回调/令牌互斥轮换/revoke/拉分 HTTP）
```

浏览器预览由 `src/services/webStore.ts` 承担本地操作（localStorage），浏览器模式禁止在线个人 Token 与水鱼 OAuth 请求（水鱼卡片在浏览器预览中明确提示桌面端专属），避免 CORS、凭据暴露和“假装同步成功”。

## 2. 数据库与迁移

- 默认路径：`%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db`，环境变量 `MAIMAILAB_DB_PATH` 可覆盖。
- 连接 PRAGMA：`foreign_keys=ON`、`journal_mode=WAL`、`busy_timeout=5000`；`schema_migrations(version, name, applied_at)` 记录已执行迁移。
- 迁移流程：`open_database` 只执行未记录的版本（`0001`、`0002`）；已有 `profiles` 表但缺 v2 时先用 `VACUUM INTO` 写出 `maimailab-pre-0002-backup-<ts>.db` 一致性快照，失败即中止不执行 DDL；随后单事务执行 DDL + 写 `schema_migrations`；最后 `recompute_all_groups` 对齐非人工分组。二次冷启动不再重放建表 SQL。
- 核心约束：
  - `score_observations.source_kind` 枚举：`manual, csv, json, lxns, divingfish, screenshot, migration, demo`（v1 建表时已含 `divingfish`）。
  - `achievement_1e4` 范围 `0..=1010000`；`chart_type` 为 `SD/DX`（UTAGE 不建 `charts` 行）。因此超过 101% 的宴会双人成绩必须**在入库前拦截排除**，不能硬塞进 `score_observations`。
  - `profile_chart_groups` 每档案分组（`manual_override=0` 自动、`=1` 人工覆盖）；`practice_goals` / `practice_events` CHECK 枚举见 `0001_init.sql`。

## 3. 幂等、同步状态机与水鱼同步事务

- **普通 CSV/JSON 导入**：逐行反序列化 `ScoreInput`（兼容 snake/camel alias），错误行收集进 `report.errors`，合法行单事务写入并按 `UNIQUE(profile_id, source_hash)` + 内容指纹去重。
- **备份还原**：`schemaVersion=2` 严格预检，`unchecked_transaction` 内任一行报错直接 drop 事务回滚，零错误才恢复 goals/settings/profile。
- **LXNS 同步**：先事务外写 `sync_runs='running'`；随后拉取结果导入、`utageExcluded` 计数与状态更新在同一事务完成，失败标 `failed` 不留永久 `running`。
- **水鱼 OAuth 同步**：
  - `sync_divingfish_scores` 接收水鱼 `/player/records` 原始响应（`{"records": [...], "rating": ...}`）。因内容哈希覆盖 profile、谱面外部 ID、类型、难度、达成率、FC/FS、DX 分与来源 Rating（**不含 `observed_at`**），重复同步相同成绩 `unchanged` 跳过、成绩提升则产生新观察记录并由 `select_b50` 按谱面取最佳。
  - 事务开头清理过期超时的 `running` 记录；先对每条记录做谱面类型归一化与 `is_divingfish_utage` 宴会场排除，再做达成率/难度校验，按 `external_song_id`（水鱼 `song_id`）经 `find_lxns_chart`（`song_external_ids` + `chart_type` + `difficulty_index`）及曲名兜底匹配谱面并反查 `songs.title`；最后重算非人工分组并写 `sync_runs` 最终状态（全成功 `success`、部分行错误或字段异常 `partial`、整体数据库错误回滚业务写后单独标 `failed`），完成后调用 `rebind_unmatched_scores_tx` 尝试回填历史未匹配行。
  - 同步 `sync_runs.account_id` 当前水鱼写入路径未额外关联第三方账号字段（保持 `null`，按 `profile_id` 隔离档案数据）。

## 4. 水鱼 OAuth 与令牌并发安全（divingfish.rs）

- `DivingFishState`（`Arc` 共享）：`busy: AtomicBool` 防止并发发起授权/同步/断开互踩；`cancel: AtomicBool` 配合「取消授权」中断回环等待；`token_lock: Mutex<()>` 串行化所有读写令牌文件与刷新临界区。
- 回环监听：绑定 `127.0.0.1:0` 由系统分配空闲端口，校验请求方法与路径 `/callback`、精确比对 `state`；非匹配 `state` 的请求（如端口扫描或跨站伪造）拒绝且不结束正常等待；`/favicon.ico` 单独 404 处理避免干扰；处理 `error` 参数或正常 `code` 参数后回 HTML 提示页。
- 刷新原子性：过期前 60 秒判定需刷新，持 `token_lock` 后**重读磁盘最新令牌**（防多步操作间已刷新），POST `grant_type=refresh_token` 成功后先序列化写 `divingfish-oauth.json.tmp` 再 rename 替换正式文件，最后返回 `access_token`；若响应意外漏带新 `refresh_token` 则沿用旧值兜底。业务拉分 401 时重读文件若有更新 access token 则重试一次。
- 状态与前端边界：`divingfish_oauth_status` 只返回元数据；`divingfish_connect_and_sync` 内部串起 OAuth + `fetch_records` + `db::sync_divingfish_scores`；`divingfish_disconnect` 请求撤销并删除本地文件（远端撤销失败不静默伪装成功，如实返回撤销状态字段）。

## 5. 安全与文件保存

- Tauri capabilities 保持 `core:default`，文件导出对话框在后端 Rust 调用 `tauri-plugin-dialog`（`spawn_blocking` 不阻塞主线程），成功返回含 `"mode": "native"`，取消返回 `{"saved": false}`。
- 生产 CSP：`default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ipc: http://ipc.localhost https://maimai.lxns.net`。其中 `ipc: http://ipc.localhost` 是 Windows WebView2 下 Tauri IPC 必需项；水鱼外部 HTTP 请求全部由 Rust `reqwest` 发出，前端不直接 `fetch` 外部域，因此 CSP 不需要也不应额外放开 `diving-fish.com`。
- 打包资源：`tauri.conf.json` `bundle.resources` 为 `{"resources/WebView2Loader.dll": "WebView2Loader.dll"}`，保证 NSIS 安装根目录含 `WebView2Loader.dll`。
- SQL 全部参数绑定；React 默认转义，不使用 `dangerouslySetInnerHTML`。
