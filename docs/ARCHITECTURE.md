# 架构说明

## 1. 分层

```text
React UI (src/pages, src/components)
        ↓ invoke / service API
Tauri Commands (src-tauri/src/commands.rs)
        ↓
导入解析 / Provider 响应校验 / Rating 领域层
        ↓
SQLite 事务与迁移 (src-tauri/src/db.rs, migrations/)
```

浏览器预览模式下，`src/services/api.ts` 将同一组操作切换到 `webStore.ts`。该模式用于 UI 开发和无 Rust 环境演示，不替代 Tauri/SQLite 桌面验收。

## 2. 模块边界

- `domain/rating.rs`：精确小数解析、系数、单曲 Rating、B50 去重/分组/截断、模拟。
- `import_export/parse.rs`：导入字段规范化、难度/类型转换、CSV 公式注入转义。
- `providers/mod.rs`：LXNS HTTP 客户端、限流友好的手动请求、响应包装兼容。
- `db.rs`：迁移、演示数据、参数化 SQL、事务导入、查询 DTO、同步记录。
- `commands.rs`：Tauri 命令和状态锁；不把 SQL 暴露给前端。
- `src/domain/rating.ts`：浏览器预览和即时 UI 模拟使用的同构规则；Rust 是桌面持久化计算的主要实现，后续应通过 Tauri 命令收敛模拟器入口。

## 3. 数据库

数据库位于：

```text
Windows: %LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db
```

实际 Tauri identifier 为 `net.maimailab.desktop`。连接启用：

- `foreign_keys=ON`
- `journal_mode=WAL`
- `busy_timeout=5000`
- `schema_migrations` 版本记录

核心表包括：`profiles`、`provider_accounts`、`catalog_snapshots`、`songs`、`song_external_ids`、`charts`、`chart_revisions`、`aliases`、`chart_mappings`、`score_observations`、`play_attempts`、`judgments`、`sync_runs`、`rating_snapshots`、`b50_items`、`practice_goals`、`practice_events`、`evidence_files`、`app_settings`。

达成率统一使用 `achievement_1e4 INTEGER`：

```text
100.5000% -> 1,005,000
101.0000% -> 1,010,000
```

## 4. 幂等与事务

- 导入记录使用 profile、曲名、类型、难度、达成率、时间、DX 分、FC 和外部事件生成 SHA-256 `source_hash`，并在 profile 内唯一。
- 单文件导入在一个事务中提交；行级错误被收集，合法行仍可提交。后续可改为“全部成功或全部回滚”的严格模式选项。
- LXNS 同步先请求网络，成功后再开启数据库事务；网络失败不清理旧成绩。
- 曲库谱面定数和物量保存在 `chart_revisions`，避免版本更新覆盖历史。

## 5. 安全

- Tauri capabilities 仅启用 `core:default`。
- CSP 限制脚本源为 `self`，网络连接仅允许 LXNS 与水鱼 API 域名。
- SQL 全部使用参数绑定；前端转义由 React 默认完成，不使用 `dangerouslySetInnerHTML`。
- 文件读取仅来自用户主动选择；导出由浏览器/WebView 下载或后续系统保存对话框完成。
- 不请求任意 URL、不执行 shell、不读取任意路径。

## 6. 后续架构任务

1. 将 B50 模拟和推荐排序完全改为 Rust 命令，减少 TS/Rust 双实现漂移。
2. 增加 alias 同步、Diving-Fish provider 和 OAuth/PKCE 回调服务。
3. 增加 `rating_snapshots` 定时/手动快照写入，形成真实历史曲线。
4. 引入虚拟列表和 SQL 分页，在 5000 谱面/10000 成绩规模下实测 <200ms。
5. 增加 Windows DPAPI/Credential Manager 存储 Token。
