# MaimaiLab 项目交接与维护说明

版本：**0.1.4-preview**（2026-12-28，UTC+8）

## 1. 当前状态速览

- 技术栈：Tauri 2、Rust（`rusqlite` bundled、`reqwest` rustls + `blocking`）、React 18、TypeScript、Vite、Vitest。
- 桌面持久化：`DbState`（`Mutex<rusqlite::Connection>`）+ SQLite；浏览器预览走 `src/services/webStore.ts`（localStorage）。
- v0.1.2 正式接入水鱼 OAuth 并完成首轮真号实测；v0.1.3 在 6 路审计核实基础上修复了水鱼 DX `song_id` +10000 偏移匹配、断开授权并发竞态（先删本地再 revoke）、rebind 占位标题阻断回填、手动导入同名误绑、providers 字典预播种与 `THIRD_PARTY_NOTICES.txt` 随包分发，并在 0.1.3 正式 release 二进制上完成真号 OAuth 同步与断开撤销复测。
- **所有 v0.1.0-preview 安装包与中间版 v0.1.1-preview 均废止**，对外仅分发 v0.1.4-preview（0.1.3 与 0.1.2 目录保留作历史对照，0.1.0/0.1.1 继续废止）。v0.1.4 另修复了设置页版本标签漏改与手动占位谱面被练习目标保留后的重导 UNIQUE 冲突及孤儿行问题（行级 SAVEPOINT + 三段式查找）。

## 2. 不可破坏的后端不变量

1. **迁移绝不无条件重放**：新增表/列必须新建 `0003_*.sql` 并递增 `migrate()` 版本清单，禁止改 `0001_init.sql` 期望旧库重跑；升级前 `VACUUM INTO` 备份失败必须中止。
2. **真实 schema 先查 SQL**：`charts.availability` 枚举 `available, locked, disabled, unreleased, utage`；`current_rev` 在 `charts`；`score_observations` 只有 `rating_reported`（无 `rating_source` 列），`achievement_1e4` 上限 `1010000`，`source_kind` 限定 8 枚举值；UTAGE 不建 `charts` 行。
3. **前端 JSON 统一 camelCase**：手工 `json!` 或 `#[serde(rename_all="camelCase")]` 必须与 `src/domain/types.ts` 对齐。
4. **每档案分组隔离**：自动分组只改 `manual_override=0` 的 `profile_chart_groups`，人工覆盖传 `manual_override=1`，恢复自动传 `"auto"`；UI 读 `pcg` 分组而非遗留 `charts.b50_group`。
5. **导入与还原语义不同**：普通导入允许部分提交但 `errors` 必须如实返回；备份还原任何一行错误整体回滚。
6. **两类 Token 策略严格区分**：
   - LXNS `X-User-Token`：**零持久化**，只进单次请求函数内存。
   - 水鱼 OAuth 令牌：只存 `db_path` 同目录 `divingfish-oauth.json`（独立文件原子写），**绝不写 SQLite、settings、备份 JSON、导出文件或传给前端**。刷新必须在 `token_lock` 内重读磁盘并**先落盘轮换后的新 refresh_token 再请求业务**——违反此顺序极易因水鱼强制轮换 + 并发刷新导致整条令牌链被服务端判泄露吊销。
7. **水鱼宴会场预过滤**：不得删掉 `is_divingfish_utage` 前置判断（`level` 带 `?` / `song_id >= 100000` / LXNS 纯宴会条目），否则 200% 宴会达成率会污染 `errors` 与未匹配计数。
8. **水鱼 DX ID 偏移与 rebind 一致性**：水鱼 DX `song_id` 为 LXNS 基础 ID + 10000，匹配与 `rebind_unmatched_scores_tx` 必须走 `df_dx_offset_map`（带曲名兼容校验，占位标题视为无标题）→ `direct_map` → 唯一标题匹配的优先级；断开授权必须先删本地文件再做远端 revoke 且全程持有 `token_lock`/`busy` 互斥。

## 3. 前端服务层与双实现

- `src/services/api.ts` 是 UI 唯一入口。水鱼相关 5 个接口在浏览器 `webStore.ts` 分支明确返回“仅桌面端支持”提示（不伪造授权），桌面分支调 Tauri 命令。水鱼文案格式化在 `src/services/divingfishReport.ts`（有 Vitest 覆盖）。
- `webStore.refreshWebDerived` 负责非人工分组、UTAGE `excluded`、B50 与 ruleset 重算。
- 前端即时模拟 `src/domain/rating.ts` 与后端 `src-tauri/src/domain/rating.rs` 公式必须同步修改并跑两边测试（AP/AP+ 规则注释见 `docs/RATING_RULES.md`）。

## 4. 测试命令与实测通过情况

Linux 核心（无 GTK 可跑）：

```bash
npm run typecheck          # 通过（0 error）
npm test -- --run          # Vitest 13/13 通过（含 divingfishReport 2 项）
./scripts/verify_core.sh   # 8 项单测 + 12 项 SQLite 集成测试全部通过
```

Windows 桌面构建：

- 构建环境需设 GNU/MSVC 对应 linker 变量；`cargo test --lib` 验证 **16/16** 单元测试通过（0.1.3 为 14 项，0.1.4 新增全角空格/补曲库 rebind 幂等、练习目标钉住占位后重导防孤儿行 2 项）。注意 GNU 下 `cargo test` 编译依赖 `cdylib` 的全量集成测试可执行文件时会报 `export ordinal too large: 114473`，因此 Windows 用 `cargo test --lib`（链接 rlib）跑测试，`verify_core.sh` 在 Linux 跑集成测试。
- release 二进制里 Wry 显式设置浏览器启动参数会覆盖 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 环境变量，因此正式包 GUI 验收使用 UIAutomation/AX（`omni_device_use`）直接驱动窗口，而不是依赖 CDP 端口（正式包实测无调试端口开放）。

## 5. 已知外部边界（后续维护需知）

1. 无 OV/EV 代码签名，`Get-AuthenticodeSignature` 为 `NotSigned`，SmartScreen 提示属预期外部限制；消除需商业证书采购成本。
2. LXNS 个人同步无真实 Token 活测；公共曲库在线刷新在构建机 Node/curl 下曾遇 `maimai.lxns.net` TLS 失败（水鱼域名 reqwest 正常），用户网络若遇此情况可下载 LXNS 曲库 JSON 本地导入（已实测支持）。
3. 水鱼 `divingfish-oauth.json` 未做 DPAPI 加密；30 天 refresh token 到期后需用户重新点一次授权（无后台自动续期，仅点击同步时刷新）；水鱼配额、成绩掩码、用户协议同意状态均受官方控制。
4. 水鱼 `title` 字段部分存在（可能为 U+3000 空白）且缺可靠游玩时间：0.1.3 真号实测未匹配已从 3 降至 **1**（仅剩 `song_id=11639` / 基础 ID `1639` / `Burn My Soul`，不在当前 LXNS 快照中；`11422` 已自动匹配到 LXNS `1422`），未匹配行不影响 B50，补入对应 LXNS 曲库后自动回填。另记录若干留待后续版本的小项（跨源 CSV 与水鱼观察行并存但 B50 不受影响、`latestSync` 未按档案过滤、备份还原后重匹配等，详见 CHANGELOG 0.1.3 节）。
5. 多 profile UI 切换器、`rating_snapshots` 历史总 Rating 自动写入、OCR 截图识别、自动更新仍未实现；RTSS `RTSSHooks64.dll` 外部注入冲突需用户侧规避（已写进所有使用说明）。

## 6. 仓库与交付物路径

- 规范 Git 仓库（Linux canonical）：`/home/user/Doubao/chats/38412698351705893/MaimaiLab`
- Windows 最终交付目录：`<Windows user directory>\Doubao\chats\2026-12-28\new-chat-19\MaimaiLab-v0.1.4-preview`
- 旧 0.1.0 废止包目录（保留未删，仅识别）：`<Windows user directory>\Doubao\chats\2026-12-28\new-chat-15\deliverables`

SHA256、canonical commit hash、包级冒烟与真实 OAuth 全链路记录见 `docs/QA_REPORT.md` 与交付目录 `SHA256SUMS.txt`、`交付说明.md`（commit hash 写在外部交付说明中，避免仓库文档自引用哈希循环）。
