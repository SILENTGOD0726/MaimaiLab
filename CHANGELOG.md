# Changelog

本项目版本号遵循预览阶段实际完成度；日期为 UTC+8。

## 0.1.4-preview — 2026-12-28（当前推荐交付版）

本版本源自 `v0.1.3-preview` 交付后的主线自查，以及对统筹组织第二轮 6 路只读审计（`task2-1`~`task2-6`）回执的逐条独立核实。**6 路一致确认 P0=0**；其中两处真实 P1（设置页版本标签漏改、手动占位谱面重导唯一键冲突及孤儿行）全部修复并配了 Rust 回归测试，若干低风险体验/边界加固一并合入。**取代 v0.1.3-preview**，0.1.3 与 0.1.2 已交付目录均保留未动。

### 核实并修复的真缺陷

- **手动占位谱面被练习目标保留后重导撞唯一键 + 半截孤儿行（P1，第二轮 4 号）**：
  - 链路：未匹配手动导入创建占位 `P` → 用户对 `P` 建练习目标 → 补导曲库触发 rebind 把分数迁往正式谱面 `R`，但 `P` 因被 `practice_goals` 引用而保留 → 再次手动导入同名曲时 `find_or_create_chart` 未排除 `origin_version IS NULL` 的 `P`，看到 `[P, R]` 两个候选而新建占位，撞 `chart_mappings` 的 `UNIQUE(provider, source_chart_id)`（键 `manual:{normalized}:{type}:{diff}` 是确定性的）。
  - 连带缺陷：`import_in_tx` 逐行捕获错误但未回滚该行已执行的写入，导致每次失败导入在提交事务中留下 +1 `songs`、+1 `charts` 孤儿行，且 `unresolved` 计数器在报错前已累加。
  - 修复：① `find_or_create_chart` 候选查询限定 `c.origin_version IS NOT NULL` 且仅恰好 1 个候选（同名可按歌手收窄）才直接复用；② 未唯一命中时先按 `provider='manual'` 和确定性 `source_chart_id` 查已有占位映射并复用；③ 最后才新建占位。② `import_in_tx` 每行包 `SAVEPOINT ml_import_row` / `ROLLBACK TO` / `RELEASE`，计数器只在整行成功 `RELEASE` 后累加，失败行不留任何写入。
- **设置页版本标签与请求 UA 漏改（P1，第二轮 5 号 + 主线自查）**：`src/pages/WorkPages.tsx` 设置页「版本与来源」中无 `v` 前缀的 `0.1.2-preview` 被编进了 0.1.3 三包；另有 `src-tauri/src/providers/mod.rs` 两处 LXNS `User-Agent` 仍为 `0.1.2-preview`。现引入单一常量 `src/version.ts` 的 `APP_VERSION`，`App.tsx`（侧栏与 Onboarding）和 `WorkPages.tsx` 共同引用，避免多处手抄再漂移；全工程版本号、Cargo/npm 元数据与水鱼/LXNS UA 统一为 `0.1.4-preview`。

### 一致性、边界与体验加固（低风险合入）

- **DX 偏移查找顺序严格同序**：`find_divingfish_chart` 的 DX 查找统一为先查 `song_id - 10000` 偏移键、再回退直等、最后唯一曲名匹配，与 rebind 同序。经对真实 LXNS 快照统计，普通非宴会曲 `id` 范围为 `8..2025`（`10001..99999` 区间 0 首、`(n, n+10000)` 双普通曲对数 0，纯宴会曲 67 个均在 `100018..161852` 且不建普通 `charts` 行），两 map 键原本就严格互斥，此处属消除代码顺序漂移的预防性统一。
- **全角空格曲名展示可读标签**：LXNS `1422` 官方标题本身为全角空格 `U+3000`（全库唯一 `title_key` 为空的曲目），曲库列表原先显示为空白；现仅在展示 SQL 中对 `trim(s.title, ' ' || char(0x3000))=''` 的曲目显示 `未命名曲目（曲名空白 · <artist或ID>）`，不改库内原始标题与 `title_key` 匹配键。成绩列表该行保留可读占位名。
- **占位清理保护收紧**：rebind 末尾清理占位子查询统一限定 `id LIKE 'chart_local_%'`（替代原 `NOT LIKE 'demo_%'`，避免极端情况下上游缺 `version` 导致 `origin_version IS NULL` 的正式谱面混入清理），并补充 `play_attempts` 和 `b50_items` 的 `NOT EXISTS` 保护。所有指向 `charts(id)` 的外键均为 `ON DELETE CASCADE` 或 `ON DELETE SET NULL`，SQLite `PRAGMA foreign_keys=ON` 下清理不会触发外键约束失败（该担心经 schema 核查不成立）。
- **OAuth 细节打磨**：`run_oauth` 在换到 token 后检测用户已取消时，先释放 `token_lock` 再对刚签发的 token 做 best-effort 服务端撤销（本地绝不落盘），减少服务端孤儿令牌链；`perform_disconnect` 在本地 HTTP 客户端初始化失败时明确提示“远端撤销未完成”；`divingfish_disconnect` 的 busy 冲突报错改为准确指引（同步中提示等待完成，不再笼统让用户点同步时并不显示的“取消授权”按钮）。
- **打包合规**：便携包加入 `LICENSE`（共 5 个文件：`MaimaiLab.exe`、`WebView2Loader.dll`、`THIRD_PARTY_NOTICES.txt`、`LICENSE`、UTF-8 BOM `使用说明.txt`）；`THIRD_PARTY_NOTICES.txt` 头部版本同步为 `0.1.4-preview`（231,746 B，UTF-8 无 BOM LF 换行、无乱码替换符）。

### 测试与真号验证边界（如实记录）

- **Windows**：`cargo test --lib` **16/16 通过**（新增全角空格/补曲库 rebind 与幂等测试、练习目标钉住占位后补曲库再重导 3 次全绑正式谱面且零孤儿行测试）；`npm run typecheck` 0 错误，Vitest **13/13 通过**。
- **Linux**：`scripts/verify_core.sh` **10 单元测试 + 12 集成测试全部通过**（`db.rs` 与 Windows 构建源码一致）；`typecheck` 与 Vitest **13/13** 通过。
- **Windows 三包**：user NSIS 与 machine NSIS 静默安装退出码 0、启动 13 秒主窗口响应正常、静默卸载后 `maimai-lab.exe` 与 `THIRD_PARTY_NOTICES.txt` 均删除；便携 ZIP 解压含 5 个正确文件、中文文件名正常，主程序 13 秒响应正常。安装包 PE `FileVersion` 均为 `0.1.4-preview`，构建产物 JS bundle 含 `0.1.4-preview` 且不含旧的 `0.1.2-preview` 设置页标签。二进制 Authenticode 均为 `NotSigned`。
- **OAuth 真号复测说明**：水鱼 OAuth 完整真号全链路（授权 → 拉分 1,908 入库 / 38 宴会排除 / 1 未匹配 → `11422` 对齐 LXNS `1422` → 断开删除本地令牌并服务端撤销）是在 **v0.1.3 正式 release 二进制**上实测通过的。0.1.4 未再要求用户浏览器重新授权：0.1.4 的令牌交换/刷新/拉分主流程代码与 0.1.3 完全一致，仅新增“已换到 token 但用户已取消”分支的 best-effort 撤销与断开报错文案微调，上述改动已由离线单测与代码审查覆盖。
- 第三轮次审计中部分未采纳条目（已逐条核实为非问题或已修）：① 清理 DELETE 会触发外键失败 —— 全部 FK 为 CASCADE/SET NULL，Python 内存库实测 `foreign_key_check` 无违规；② 手动/非水鱼 `external_song_id` 命名空间混淆 —— 手动导入 `INSERT INTO score_observations` 不写该列（恒 NULL），无此风险；③ canonical `PRIVACY.md` 写“不持久化 Token”或漏列 `auth.diving-fish.com`、`RATING_RULES.md` 写“AP+1 尚未验证”——经核对 canonical 原文均不存在（审计方部分参照了 MSI 旧副本或不同小节标题）。

---

## 0.1.3-preview — 2026-12-28（已被 v0.1.4-preview 取代，原目录保留）

本版本基于 6 路并行代码审计产物，由主线逐条对照真实源码核实后落地（3 项审计报告条目经核实属于误报或 0.1.2 已修复问题，未返工；其余确认真缺陷全部修复）。**取代 v0.1.2-preview**，0.1.2 已交付目录保留不变。

### 水鱼同步与匹配修复

- **水鱼 DX `song_id` +10000 命名空间偏移**：水鱼 DX 记录 `song_id = LXNS 基础 ID + 10000`（如 `10030` ↔ LXNS `30`；`11422` ↔ LXNS `1422`）。新增 `find_divingfish_chart`：先走水鱼 DX 偏移映射 `df_dx_offset_map` 并做曲名兼容校验（水鱼曲名或占位标题与曲名库交叉核验），再走直查/标题唯一匹配。实测此前未匹配的 `11422` 现已正确绑定到 LXNS `1422` 的 DX 谱面。
- **更正 0.1.2 关于“3 条未匹配均为 LXNS 未收录”的说法**：0.1.2 遗留的 3 条未匹配行实际包含 `11422`（2 条，LXNS `1422` 有 DX 谱面，但其曲名为全角空格 `U+3000`，旧标题兜底因此失败）和 `11639`（1 条，对应基础 ID `1639`，曲名 `Burn My Soul`）。0.1.3 真号复测确认未匹配从 **3 降为 1**，唯一剩余的 `11639`（基础 `1639`）才确实不在当前 LXNS 曲库快照中。
- **宴会场命名空间加固**：`is_divingfish_utage` 新增 `song_id >= 100000` 水鱼宴会 ID 区段识别（当前 LXNS 普通曲最大 ID 为 2025，≥100000 条目全部为宴会曲），即便宴会场无 `?` 且 `type="DX"`、达成率超 101% 也在达成率校验前排除；测试合成普通曲哨兵改用 `19999`。
- **`unresolved` 口径修正**：返回值与 `sync_runs.unresolved_count` 改为事务内 SQL 实查 `chart_id IS NULL` 的最终未匹配剩余数（前端文案改为“仍未匹配”），不再把已回填行重复计入。
- **脏行与 `null` 防御**：JSON `"song_id": null` 不再被转成字符串 `"null"`；缺有效 `song_id` 且曲名为空、或 `dxScore < 0` 明确报行错误；曲名优先取非空白 `record.title`，其次非空白 LXNS 曲名（过滤纯全角空格），最后兜底 `水鱼曲目 ID <ext>`。
- **rebind 占位标题修复与加固**：rebind 不把占位串（`水鱼曲目 ID …`、`水鱼 #…`、`LXNS #…`）当作真实曲名做一致性过滤，并在绑定成功后把占位标题自动更新为曲库正式曲名；匹配顺序对水鱼行限定在 `df_dx_offset_map` → `direct_map`（均校验曲名兼容）→ 唯一标题匹配，防止跨命名空间盲绑。

### 令牌与断开安全

- `divingfish_disconnect` 现在获取 `busy` 互斥（同步/授权进行中拒绝并发断开）并进入 `token_lock`，设置取消标志；**先删除本地 `divingfish-oauth.json` 及残留 `.tmp` 文件，再尽力向水鱼服务端发起 revoke**，避免同步/刷新途中后台把新 refresh_token 重新写回磁盘的竞态；结束后复位取消标志。
- `run_oauth` 首次拿到令牌落盘同样持有 `token_lock` 并检查取消标志；`divingfish_sync_now` 启动同步前清除残留取消标志。

### 导入、字典表、UI 与合规

- **手动导入同名异曲防误绑**：`find_or_create_chart` 对同名多候选在传入非空 `artist` 时优先按歌手精确匹配收窄，**仅当最终候选恰好 1 个才复用**，否则新建本地待定谱面隔离。
- **导入去重事件字段**：`import_in_tx` 去重条件补入 `external_event_id`（双方均非空时必须一致），避免不同来源/事件同分被误去重。
- **字典表预播种**：`open_database` 每次迁移后 `ensure_provider_dictionary` 以 `INSERT OR IGNORE` 写入 `provider_lxns` / `provider_divingfish`（非演示数据库打开后 `providers` 不再为空，`provider_accounts` 外键可用）；`seed_demo` 同步改为 `INSERT OR IGNORE` 防 UNIQUE 冲突。
- **UI 完善**：成绩表“来源”下拉新增“水鱼”筛选项，来源标签显示中文；水鱼卡片补充关闭成绩掩码、最佳快照无游玩时间、提升追加新观察、DX +10000 自动对齐提示。
- **许可证随包分发**：新增 `src-tauri/resources/THIRD_PARTY_NOTICES.txt`（按 `cargo metadata` SPDX 标识与 npm license 字段去重生成，235,909 B），通过 `bundle.resources` 映射进安装目录与便携包；`NOTICE` 指向该文件；`.gitignore` 排除 `divingfish-oauth.json` 与 `.tmp`。
- 版本号统一为 `0.1.3-preview`。0.1.0 与 0.1.1 继续废止，0.1.2 被 0.1.3 取代。

### 验证与已知限制

- Windows `cargo test --lib` **14/14** 通过（新增断开离线清文件、DX 偏移/脏行/区段规则、同名多曲不误绑 3 项单测）；Linux `scripts/verify_core.sh` **8 项单测 + 12 项集成测试全部通过**（集成测试额外抓出并修复了占位标题阻断回填问题）；Windows 与 Linux 前端 `tsc --noEmit` 及 Vitest **13/13** 均通过。
- 0.1.3 三类 Windows 包静默安装/启动 13 秒响应/卸载清理全部通过，安装目录与便携包均含 `THIRD_PARTY_NOTICES.txt`。
- **0.1.3 正式 release 二进制真号 OAuth 复测通过**（隔离 `MAIMAILAB_DB_PATH`）：真实 LXNS 曲库 1,376 首 / 5,621 谱面落库；Edge 授权成功，同步 `status=success`，新增 **1,908**、宴会场排除 **38**、字段错误 **0**、仍未匹配 **1**（`11639` / `Burn My Soul`），与数据库实查 `chart_id IS NULL` 计数一致；`11422` 自动对齐 LXNS `1422`；令牌独立落盘且 access/refresh token 字节均不在 SQLite 中出现；点击断开撤销后本地令牌文件删除、无残留临时文件、1,908 条本地成绩保留。测试后临时库与令牌已全部清理，默认数据库 `profiles=0、divingfish 成绩=0` 零污染。
- **记录的已知限制（留待后续版本，未在本版大改）**：CSV 与水鱼跨来源哈希不互通导致同谱面观察行并存（B50 按 `chart_id` 取最佳值不受影响，仅观察列表条数可能增加）；多进程同时首次启动 v1→v2 迁移存在 TOCTOU 竞争窗口；程序崩溃可能遗留 `sync_runs.status='running'` 行；概览 `latestSync` 未按当前档案过滤；备份还原对 `chart_id` 的处理依赖重新匹配；手动录入极快双击防重与 960×640 窄窗口 `.grid.cols-2` 双列挤压属低优先级打磨项。

## 0.1.2-preview — 2026-12-28（历史版本，已被 0.1.3-preview 取代）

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
- **废止声明**：`v0.1.0-preview`（P0 二次启动崩溃等）与中间测试版 `v0.1.1-preview`（无水鱼 OAuth、宴会场分类未修复）均不建议分发使用，请统一使用 `0.1.3-preview`。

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
