# Changelog

本项目版本号遵循预览阶段实际完成度；日期为 UTC+8。

## 0.1.2-preview — 2026-12-28（当前推荐交付版）

### 新增

- **水鱼查分器官方 OAuth 只读同步正式落地并通过真实账号在线活测**：
  - 新增 `src-tauri/src/divingfish.rs`：OIDC 发现文档（强制 `https` + 主机 `auth.diving-fish.com` 校验）、PKCE S256（RFC 7636 交叉验证）、`state` 防 CSRF、回环地址 `127.0.0.1` 随机端口监听（180 秒超时与取消按钮）、浏览器优先 Edge 打开授权页。
  - 公开客户端不传 `client_secret`（实测官方多传会返回 401 `invalid_client`）；仅请求 `openid prober.records.read`。
  - 令牌原子落盘至数据库同目录 `divingfish-oauth.json`（`.tmp` 写入后 rename）；互斥锁内重读磁盘令牌、过期前 60 秒判断刷新、**强制先保存轮换后的新 refresh_token 再使用 access_token**；401 时重读文件防并发轮换冲突后重试一次。
  - 5 个 Tauri 命令：`divingfish_oauth_status`、`divingfish_connect_and_sync`、`divingfish_sync_now`、`divingfish_cancel_oauth`、`divingfish_disconnect`；状态接口只返回布尔/过期时间/scope/busy 等元信息，绝不把原始 token 传给前端。
  - 前端导入管理页新增水鱼 OAuth 卡片与进度/结果反馈（`src/services/divingfishReport.ts` 含 Vitest 单测）。
- `db.rs` 新增 `sync_divingfish_scores`：按水鱼 `song_id` 关联本地 LXNS `song_external_ids` 与 `charts` 匹配谱面并反查曲名（`dxScore` camelCase、`ra` 单曲 rating），写入 `score_observations(source_kind='divingfish')`；内容哈希不含观测时间保证幂等；支持 `rebind_unmatched_scores_tx` 补曲库后回填；事务内重算分组并如实记录 `sync_runs`（`running → success/partial/failed`）。

### 实测中发现并修复的真实缺陷

- **水鱼宴会场谱面误判（重要）**：真实拉取 1,946 条记录时发现，水鱼把部分宴会场（UTAGE）记录返回为 `type="DX"`、`level="13?"` 等带 `?` 等级，部分 `song_id` 指向 LXNS 纯宴会曲目（如 `[協]Love You`），且双人合作达成率可达 195%–202%。旧逻辑把超 101% 的 11 条记为“字段错误”、把其余宴会记录留作“未匹配”，导致每次同步永远显示 `partial`。
  - 修复：新增 `is_divingfish_utage` 在达成率校验与入库前识别宴会场特征（`level` 以 `?` 结尾，或 `song_id` 在本地 LXNS 关联的歌曲没有任何 DX/SD 普通谱面），显式归入 `utageExcluded` 跳过，不写入成绩表。
  - 回归测试：Windows `cargo test --lib` 新增内嵌单测覆盖宴会场 201.6689% 不误报错、不入库、重复同步幂等；`scripts/verify_core.sh` 新增第 12 个集成测试覆盖宴会场排除、幂等与后续补曲库自动回填未匹配。
  - 修复后真实同步：1,946 条中入库 **1,908** 条、宴会场排除 **38** 条、真正未匹配 **3** 条（LXNS 曲库未收录曲目，入库为未匹配观察行）、字段错误 **0**，状态 `success`；本地重算 Rating **16171** 与水鱼报告总分完全一致；第二次同步 `new=0, unchanged=1908`。
- **便携包中文文件名乱码**：`Compress-Archive` 生成 zip 时非 ASCII 文件名未带 UTF-8 标志，`Expand-Archive` 解压 `使用说明.txt` 出现乱码；改用 Python `zipfile` 标准库打包（自动置 UTF-8 标志）并实测 `Expand-Archive` 解压文件名正确。

### 分发与稳定性

- 版本号统一升级至 `0.1.2-preview`（`package.json`、`Cargo.toml`、`tauri.conf.json`、UA/前端版本卡片）。
- `bundle.resources` 映射 `resources/WebView2Loader.dll` → 安装根目录 `WebView2Loader.dll`，确保 GNU 构建的 NSIS 安装包启动不缺 DLL（`0xC0000135` 根因修复，含在 v0.1.1 并延续验证）。
- 文档全部更新至 v0.1.2；5 张 `docs/screenshots/` 配图全部替换为正式 release 程序实机 1920×1080 / 960×640 高清截图（昵称使用“演示档案”，不含个人隐私）。
- **废止声明**：`v0.1.0-preview`（P0 二次启动崩溃等）与中间测试版 `v0.1.1-preview`（无水鱼 OAuth、宴会场分类未修复）均不建议分发使用，请统一使用 `0.1.2-preview`。

## 0.1.1-preview — 2026-12-28（中间修复版，已被 0.1.2-preview 取代）

### 修复

- 修复二次启动重放 `0001_init.sql` 必崩的 P0：引入 `schema_migrations` 版本化迁移 1、2，升级前 `VACUUM INTO` 自动备份 `maimailab-pre-0002-backup-*.db`，备份失败中止保护原库；启动协调重算非人工分组。
- 修复 CSP 拦截 Tauri IPC `http://ipc.localhost` 导致桌面命令不可用（`connect-src` 补 `ipc: http://ipc.localhost`）。
- 修复桌面原生保存对话框后端返回值缺 `"mode": "native"` 被前端误判为未保存；取消保存如实返回 `{"saved": false}`。
- 修复 `B50Result` 等结构体 camelCase serde、UTAGE 分组返回 `excluded`、未来配信日（UTC+8 日历日保守判断）排除、非人工分组修改设置后即时重算、前端缺失符号导入。
- 实测发现 NSIS 安装包漏带 `WebView2Loader.dll` 导致安装后 `0xC0000135`，加入 `src-tauri/resources/WebView2Loader.dll` 并通过 `bundle.resources` 映射修复。

## 0.1.0-preview — 2026-12-28（已废止）

- 首个垂直切片：Tauri 2 + React 18 + SQLite，本地档案、CSV/JSON 导入、B50 模拟、练习计划、成绩卡 Canvas、LXNS 公共/个人 Token 接口骨架与三类 Windows x64 NSIS/ZIP 产物。
- 存在二次启动迁移重放 P0、CSP IPC 拦截等问题，所有旧安装包与源码包已声明废止。
