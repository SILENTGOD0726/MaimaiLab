# MaimaiLab 项目交接与维护说明

版本：**0.1.2-preview**（2026-12-28，UTC+8）

## 1. 当前状态速览

- 技术栈：Tauri 2、Rust（`rusqlite` bundled、`reqwest` rustls + `blocking`）、React 18、TypeScript、Vite、Vitest。
- 桌面持久化：`DbState`（`Mutex<rusqlite::Connection>`）+ SQLite；浏览器预览走 `src/services/webStore.ts`（localStorage）。
- v0.1.1 修复了二次启动 P0、CSP IPC、原生保存返回值等；v0.1.2 正式接入**水鱼 OAuth 只读同步**并完成真实 Edge 登录态全链路在线实测（授权、拉分、幂等、refresh 轮换、服务端 revoke），同时修复了实测抓出的宴会场误判与便携包中文名乱码。
- **所有 v0.1.0-preview 安装包与中间版 v0.1.1-preview 均废止**，对外仅分发 v0.1.2-preview。

## 2. 不可破坏的后端不变量

1. **迁移绝不无条件重放**：新增表/列必须新建 `0003_*.sql` 并递增 `migrate()` 版本清单，禁止改 `0001_init.sql` 期望旧库重跑；升级前 `VACUUM INTO` 备份失败必须中止。
2. **真实 schema 先查 SQL**：`charts.availability` 枚举 `available, locked, disabled, unreleased, utage`；`current_rev` 在 `charts`；`score_observations` 只有 `rating_reported`（无 `rating_source` 列），`achievement_1e4` 上限 `1010000`，`source_kind` 限定 8 枚举值；UTAGE 不建 `charts` 行。
3. **前端 JSON 统一 camelCase**：手工 `json!` 或 `#[serde(rename_all="camelCase")]` 必须与 `src/domain/types.ts` 对齐。
4. **每档案分组隔离**：自动分组只改 `manual_override=0` 的 `profile_chart_groups`，人工覆盖传 `manual_override=1`，恢复自动传 `"auto"`；UI 读 `pcg` 分组而非遗留 `charts.b50_group`。
5. **导入与还原语义不同**：普通导入允许部分提交但 `errors` 必须如实返回；备份还原任何一行错误整体回滚。
6. **两类 Token 策略严格区分**：
   - LXNS `X-User-Token`：**零持久化**，只进单次请求函数内存。
   - 水鱼 OAuth 令牌：只存 `db_path` 同目录 `divingfish-oauth.json`（独立文件原子写），**绝不写 SQLite、settings、备份 JSON、导出文件或传给前端**。刷新必须在 `token_lock` 内重读磁盘并**先落盘轮换后的新 refresh_token 再请求业务**——违反此顺序极易因水鱼强制轮换 + 并发刷新导致整条令牌链被服务端判泄露吊销。
7. **水鱼宴会场预过滤**：改水鱼解析时不得删掉 `is_divingfish_utage` 前置判断或把 `?` 等级/纯宴会 `song_id` 当普通 DX 成绩校验，否则 200% 宴会达成率会重新污染 `errors` 与未匹配计数。

## 3. 前端服务层与双实现

- `src/services/api.ts` 是 UI 唯一入口。水鱼相关 5 个接口在浏览器 `webStore.ts` 分支明确返回“仅桌面端支持”提示（不伪造授权），桌面分支调 Tauri 命令。水鱼文案格式化在 `src/services/divingfishReport.ts`（有 Vitest 覆盖）。
- `webStore.refreshWebDerived` 负责非人工分组、UTAGE `excluded`、B50 与 ruleset 重算。
- 前端即时模拟 `src/domain/rating.ts` 与后端 `src-tauri/src/domain/rating.rs` 公式必须同步修改并跑两边测试（AP/AP+ 规则注释见 `docs/RATING_RULES.md`）。

## 4. 测试命令与实测通过情况

Linux 核心（无 GTK 可跑）：

```bash
npm run typecheck          # 通过（0 error）
npm test -- --run          # Vitest 13/13 通过（含 divingfishReport 2 项）
./scripts/verify_core.sh   # 6 项单测 + 12 项 SQLite 集成测试全部通过
```

Windows 桌面构建：

- 构建环境需设 GNU/MSVC 对应 linker 变量；`cargo test --lib` 验证 **11/11** 单元测试通过（含 `divingfish.rs` 的 PKCE/回环 TCP/state 拒绝/error 分支测试 + `db.rs` 的水鱼宴会场与幂等单测）。注意 GNU 下 `cargo test` 编译依赖 `cdylib` 的全量集成测试可执行文件时会报 `export ordinal too large: 114473`，因此 Windows 用 `cargo test --lib`（链接 rlib）跑测试，`verify_core.sh` 在 Linux 跑集成测试。
- release 二进制里 Wry 显式设置浏览器启动参数会覆盖 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 环境变量，因此正式包 GUI 验收使用 UIAutomation/AX（`omni_device_use`）直接驱动窗口，而不是依赖 CDP 端口（正式包实测无调试端口开放）。

## 5. 已知外部边界（后续维护需知）

1. 无 OV/EV 代码签名，`Get-AuthenticodeSignature` 为 `NotSigned`，SmartScreen 提示属预期外部限制；消除需商业证书采购成本。
2. LXNS 个人同步无真实 Token 活测；公共曲库在线刷新在构建机 Node/curl 下曾遇 `maimai.lxns.net` TLS 失败（水鱼域名 reqwest 正常），用户网络若遇此情况可下载 LXNS 曲库 JSON 本地导入（已实测支持）。
3. 水鱼 `divingfish-oauth.json` 未做 DPAPI 加密；30 天 refresh token 到期后需用户重新点一次授权（无后台自动续期，仅点击同步时刷新）；水鱼配额、成绩掩码、用户协议同意状态均受官方控制。
4. 水鱼记录无 `title` 与 `play_time`：3 条 LXNS 未收录曲目（实测 `song_id` 11422、11639）保留为未匹配行不影响 B50，待 LXNS 收录后自动回填。
5. 多 profile UI 切换器、`rating_snapshots` 历史总 Rating 自动写入、OCR 截图识别、自动更新仍未实现；RTSS `RTSSHooks64.dll` 外部注入冲突需用户侧规避（已写进所有使用说明）。

## 6. 仓库与交付物路径

- 规范 Git 仓库（Linux canonical）：`/home/user/Doubao/chats/38412698351705893/MaimaiLab`
- Windows 最终交付目录：`<Windows user directory>\Doubao\chats\2026-12-28\new-chat-19\MaimaiLab-v0.1.2-preview`
- 旧 0.1.0 废止包目录（保留未删，仅识别）：`<Windows user directory>\Doubao\chats\2026-12-28\new-chat-15\deliverables`

SHA256、包级冒烟与真实 OAuth 全链路记录见 `docs/QA_REPORT.md` 与交付目录 `SHA256SUMS.txt`。
