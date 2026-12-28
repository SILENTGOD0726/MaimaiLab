# MaimaiLab 质量保证报告（QA Report）· v0.1.4-preview

报告日期：**2026-12-28（UTC+8）**  
测试平台：Windows 11 x64 本机（MSI，微星小飞机/RTSS 存在环境）+ Linux 云主机核心测试环境  
被测版本：`0.1.4-preview`（Tauri 2 + Rust `x86_64-pc-windows-gnu` 构建的正式 release 二进制与 NSIS/ZIP 产物）

## 1. 总体结论

`v0.1.4-preview` 在 `v0.1.3-preview` 基础上，针对**交付后主线自查 + 第二轮 6 路只读审计（`done2-1`~`done2-6`）**中经主线逐条核实为真的缺陷完成收口：**6 路报告一致确认 P0=0**；两处真实 P1（设置页「版本与来源」写死显示 `0.1.2-preview`、手动占位谱面被练习目标钉住后重导撞 `chart_mappings` 唯一键并产生半截孤儿行）均已修复并新增 Rust 回归测试；其余核实成立的优先级顺序、全角空格曲名展示、占位清理保护范围、取消后 best-effort 撤销与 busy 报错文案等低风险项同步合入。0.1.4 已通过 Windows 16/16 单测、Linux 10+12 测试、前端 typecheck 与 Vitest 13/13，以及 **0.1.4 三类正式 Windows 包的静默安装/启动/卸载与文件级冒烟**。真号 OAuth 全链路已在 0.1.3 正式二进制实测通过（见第 3 节如实说明）。

### 第二轮 6 路审计裁决摘要（主线独立核实）

| 报告来源 | 原报问题分级 | 主线裁决与去向 |
| --- | --- | --- |
| 1 号（数据字段/匹配） | P0=0, P1=0, P2=2 | DX 两 map 键在真实 LXNS 快照互斥（普通 ID `8..2025`，无 `10001..99999` 冲突）属实；0.1.4 仍统一首同步与 rebind 顺序防漂移。`11422` 全角空格展示在曲库 SQL 层补可读占位标签（不改 `title_key`）。 |
| 2 号（OAuth 安全） | P0=0, P1=0, P2=6 | 确认 0.1.3 断开竞态已修好。采纳：busy 断开报错文案不再误导点“取消授权”、换 token 后发现取消时 best-effort 远端撤销（释放锁后调 revoke，不写本地）、HTTP 客户端创建失败时注明远端未撤、去掉测试中恒真的 `assert!(!busy)`；新增回归测试一并合入。 |
| 3 号（测试与规则） | P0=0, P1=0 | 核对时主线 T5 测试断言已先行修正；确认 P0=P1=0。提出 3 段 P2 测试草稿（真占位标题替换+rebound 计数、纯宴会 0 行隔离、无引用占位物理删净）记录为后续覆盖增强，不在本次发布前为测试注释代码重建已验证二进制。`RATING_RULES.md` 经逐行核对不存在“AP+1 尚未验证”旧句（第 4 行是刻意保留的社区排序差异披露）；`PRIVACY.md` LXNS Token 零持久化与水鱼持久化分属独立小节，不存在全局误写，已将 L22 主动撤销顺序描述精确化为“先删本地再尽力 revoke”。 |
| 4 号（DB/占位边界） | 报 1 个真 P1 + 外键疑问 | **P1 属实并已修复**：占位 `chart_mappings` 确定性 `source_chart_id` 撞 UNIQUE + 失败行已写 `songs`/`charts` 未回滚（用 SAVEPOINT 与三段式查找修复，配专用单测）。其顺带担心的“DELETE 触发外键失败”经 schema 核实全部 FK 为 `ON DELETE CASCADE` 或 `ON DELETE SET NULL`（`PRAGMA foreign_keys=ON`），不会失败；仍补了 `play_attempts`/`b50_items` 业务引用保护并把清理限定到 `chart_local_%` 前缀。手动 `external_song_id` 混淆担心不成立（手动 INSERT 不写该列，恒 NULL）。 |
| 5 号（前后端契约/UI） | 报 1 个 P1（设置页版本） | **P1 属实并已修复**：`WorkPages.tsx:634` 裸 `0.1.2-preview`（无 `v` 前缀，所以此前正则漏检）已进入 0.1.3 三包；与主线自查发现的 `providers/mod.rs` 两处 LXNS UA `0.1.2-preview` 一并修复，引入单一 `src/version.ts` `APP_VERSION` 常量并升级所有版本声明到 `0.1.4-preview`。THIRD_PARTY_NOTICES 审核确认内容完整无乱码。 |
| 6 号（文档/合规） | P1 均指向文档/便携检查 | 0.1.2 交付说明“不返回曲名”笔误 0.1.3 已更正；便携包 `THIRD_PARTY_NOTICES.txt` 确认人工 staging 已放入，且 0.1.4 起再加入 `LICENSE`（共 5 文件）。其指出动态 `released_at` 导致“到期需手动刷新”基本解除的判断属实，但主界面按钮仍可用于即时重算。 |

另修正了 0.1.3 `QA_REPORT.md` 第 6 节 SHA256 文件名误写为 `v0.1.2-preview` 的文档笔误（对应哈希值原本就是 0.1.3 的）。

## 2. 自动化测试结果汇总

| 测试层级 | 命令 / 方式 | 结果 | 说明 |
| --- | --- | --- | --- |
| 前端类型检查 | `npm run typecheck`（`tsc --noEmit`） | ✅ 通过 | Windows 与 Linux 均通过，0 error |
| 前端单元测试 | `vitest run` | ✅ 13 / 13 通过 | 覆盖数据契约、rating、导入与水鱼报告格式化 |
| Linux Rust 核心测试 | `./scripts/verify_core.sh` | ✅ 10 + 12 = 22 / 22 通过 | 10 项库内单测 + 12 项 `db_flow` 集成测试 |
| Windows Rust 库单测 | `cargo test --lib` | ✅ 16 / 16 通过 | 0.1.3 的 14 项 + 新增 `divingfish_u3000_rebind_late_catalog_and_idempotency`、`manual_placeholder_with_goal_reimport_after_catalog_binds_official` |
| 前端生产构建与标签核验 | `npx tauri build` 内置 `vite build` + 产物字符串核验 | ✅ 通过 | 产物 JS bundle 含 `0.1.4-preview` 且不含旧的 `0.1.2-preview` 设置页字样；EXE `FileVersion` 均为 `0.1.4-preview` |

> 测试工具链说明：Windows GNU 目标链接 `cdylib` 的全量 `cargo test` 集成测试二进制会报 `export ordinal too large: 114473`（GNU 链接器限制），故 Windows 使用 `cargo test --lib` 跑 16 项单测，Linux 跑 12 项跨模块集成测试。源码 ZIP 由 canonical git commit 直接导出，其 `db.rs` 与 Windows 打包所用 `db.rs` 仅存在 CRLF/LF 行尾差异，代码内容逐行一致（交付时已做归一化比对）。

## 3. 水鱼 OAuth 真号全链路实测记录与 0.1.4 复测边界（如实声明）

**复测边界声明**：水鱼真号 OAuth 全链路（真实浏览器授权 → 拉分入库 → DX 偏移对齐 → 断开删令牌与服务端撤销）是在 **v0.1.3-preview 正式 release 二进制**上完整执行的（原始记录见下）。**0.1.4 出包后未再次发起用户浏览器 OAuth 授权**（0.1.3 复测结束时已主动断开撤销，再次测试需用户重新同意授权；且 0.1.4 改动了换到 token 后的取消分支，我们希望保留已签发的服务端令牌不被多余打扰）。0.1.4 相比 0.1.3：
- 未改动 OAuth `client_id`、PKCE S256、`redirect_uri`、scope、token 交换/refresh 轮换/HTTP 拉分解析代码；
- 仅新增了 `run_oauth` 在已换到 token 后检测到本地 `cancel=true` 时释放锁做 best-effort revoke 的分支（本地绝不写盘），以及 `perform_disconnect` 两处错误提示文案；断开的“busy CAS → token_lock → 先删本地 → 再 revoke → BusyGuard 复位”主路径与 0.1.3 实测版一致。
- 以上新增分支由离线代码审查与编译期检查验证，列为已声明的未真号触发项。

### 3.1 v0.1.3 正式 release 二进制真号复测原始记录（2026-12-28 早些时候执行）

在 MSI 上用便携包解压出的 **0.1.3-preview release 程序**（`MaimaiLab.exe` 大小 6,425,600 B）设置独立 `MAIMAILAB_DB_PATH` 与独立 `WEBVIEW2_USER_DATA_FOLDER` 实测，档案昵称「演示档案」：

1. **曲库**：通过原生「打开」对话框导入本地官方 LXNS JSON（在线刷新按钮当日请求 `maimai.lxns.net` 在本机代理/网络环境下报 reqwest 发送失败，见第 5 节；本地文件导入正常），SQLite 实查落库 **1,376** 首曲目、**5,621** 张谱面。
2. **OAuth 授权与首次拉分**：点击「连接水鱼并同步」自动调起 Edge 完成授权（0.1.2 撤销后需重新同意一次，再次证明此前服务端 revoke 真实有效），回调页显示「水鱼授权成功」。同步完成后实查 `sync_runs`：`status='success'`，消息为 `水鱼同步完成：新增 1908，重复跳过 0，仍未匹配 1，宴会场排除 38，字段错误 0，回填 0`。
3. **对齐与未匹配口径核验**：
   - `score_observations` 中 `source_kind='divingfish'` 共 **1,908** 行，`chart_id IS NULL` 实查恰为 **1** 行（证明返回的 `仍未匹配` 与数据库最终状态严格一致）；
   - 此前未匹配的 `external_song_id='11422'` 已通过 DX +10000 偏移正确绑定到 LXNS `external_id='1422'` 的 DX 谱面；`10030` 绑定到 LXNS `30`（`ネコ日和。`）DX 谱面；
   - 唯一剩余的未匹配行为 `external_song_id='11639'`（观察曲名 `Burn My Soul`，基础 ID `1639` 不在当前 LXNS 快照），更正了 0.1.2 时期“3 条都是 LXNS 未收录”的表述。
4. **令牌隔离**：`divingfish-oauth.json`（1,079 B）存在于数据库同目录，包含 `access_token`/`refresh_token` 等字段；逐字段读取文件中的字符串值并在 SQLite 二进制全文检索，`access_token` 与 `refresh_token` 命中均为 **False**。
5. **断开并撤销授权**：UI 点击「断开并撤销授权」后，界面徽标恢复「未连接」、按钮恢复「连接水鱼并同步」；实查本地 `divingfish-oauth.json` **已删除**（目录无任何 oauth 残留文件/`.tmp`），数据库 1,908 条本地成绩完整保留。
6. **测试后清理**：关闭测试实例并删除整个隔离目录（数据库、令牌、WebView2 缓存）及冒烟临时目录；核查非临时默认数据库 `<Windows user directory>\AppData\Local\net.maimailab.desktop\maimailab\maimailab.db` 仍为 `profiles=0、divingfish 成绩=0`，用户默认库零测试污染。

> 说明：0.1.3 沿用了 0.1.2 已验证的 PKCE/强制刷新轮换/HTTP 400 `invalid_grant` 服务端撤销链路（相关模块未改协议逻辑，仅加固了断开互斥与顺序）；下表保留 0.1.2 阶段已完成的生命周期证据供追溯，其中“未匹配 3 条均为未收录”的旧解释以本节和第 3 节更正为准。

### 附：0.1.2 阶段水鱼 OAuth 生命周期历史实测记录（0.1.2 正式 release 程序，非 0.1.3 新测项）

测试环境：独立临时 `MAIMAILAB_DB_PATH` 与独立 `WEBVIEW2_USER_DATA_FOLDER` 隔离库（绝不触碰本机默认 `%LOCALAPPDATA%` 用户数据库），档案昵称 `演示档案`。OAuth 应用 `MaimaiLab 舞萌成绩实验室`（公开 `client_id` `22c9bec89eb7f742a68f8f37ee4e88b7`）在水鱼开发者控制台状态为**「已通过审核 / 可用」**。

| 阶段 | 实测动作与证据 | 结果 |
| --- | --- | --- |
| ① 导入真实公共曲库 | 通过原生 Win32「打开」对话框导入真实 LXNS 公共曲库 JSON（1,487,646 B，SHA256 `88950edac9661b2f60f1fa37893e4acaad6311ba87b6303922507c09f08186e3`） | ✅ 导入 1,376 首曲目对应 **5,621** 张普通 DX/SD 谱面 |
| ② OAuth 授权与 PKCE 换票 | 点「连接水鱼并同步」，程序自动调起 Edge 打开 `auth.diving-fish.com` 授权页；页面显示应用名、权限仅 **1 项读取 `prober.records.read`**、回跳 `127.0.0.1:<随机端口>`；点击「同意授权」 | ✅ 回调成功，换票落盘；授权范围严格 `openid prober.records.read` |
| ③ 令牌存储与隔离 | 检查令牌文件与 SQLite 二进制内容 | ✅ `expires_at - saved_at = 900` 秒（15 分钟）；access/refresh token 保存在数据库同目录独立 JSON；**二进制扫描确认 token 字节不出现在 SQLite 数据库中** |
| ④ 首次拉分与本地 B50 重算 | 首次同步真实拉取 `/player/records` 共 1,946 条记录 | ✅ 本地重算 Rating **16171**，水鱼报告总分 **16171**（B35 11402 + B15 4769），B50 贡献谱面 **50**（35+15），总览页、成绩卡页（最佳 `LAMIA` 100.5942% FC）与模拟器数据正常 |
| ⑤ 宴会场分类缺陷发现与修复验证 | 首次拉分发现旧解析报 11 条“达成率超过 101%”和 30 条未匹配；交叉核对 LXNS JSON 确认超 101%（195%–201.67%）和 28 个组合 ID 均为 UTAGE 宴会谱面（`level` 带 `?` 或纯宴会条目） | ✅ 修复后干净库重跑：状态 **`success`**，新增 **1,908** 条，宴会场正确排除 **38** 条，字段错误 **0**，真实未匹配 **3** 条（`song_id` 11422 两张、11639 一张，因 LXNS 当前曲库未收录）。1,908 + 38 = 1,946 严丝合缝 |
| ⑥ refresh_token 强制轮换 | 用 Python 把隔离令牌文件 `expires_at` 改为 `1` 强制过期，点「一键同步已授权成绩」 | ✅ 自动触发刷新；refresh_token 的 SHA256 指纹从 `5f8b6b189c017b82` 变为 `607d2d1422bbda1f`（确认新令牌生成且已原子写盘），新过期时间仍为 900 秒后，同步成功 |
| ⑦ 幂等与去重 | 未改动数据再点一次「一键同步已授权成绩」 | ✅ 返回 `新增 0，重复跳过 1908`，`sync_runs` 记录 `new=0, unchanged=1908`；数据库总行数精确保持 **1,908** 条（无翻倍），令牌未过期时不重复刷新（refresh 指纹不变） |
| ⑧ 重新授权复用 Edge 登录态 | 再次授权时 Edge 已有登录且已同意过该 scope | ✅ 直接秒跳回环回调页（无需重复点同意），拿到全新令牌链，同步幂等通过 |
| ⑨ 断开与服务端撤销 | 备份当时有效 refresh_token 后，UI 点击「断开并撤销授权」 | ✅ 本地 `divingfish-oauth.json` 被删除；UI 徽标恢复「未连接」；数据库 1,908 条本地成绩完整保留；随后用撤销前该份原本有效的 refresh_token 请求刷新，水鱼服务器明确返回 **HTTP 400 `error=invalid_grant`**（证明服务端已撤销而非仅删本地文件） |
| ⑩ 测试后清理 | 删除测试临时令牌备份、删除隔离测试库与浏览器缓存目录，关闭测试实例 | ✅ 本机临时测试库与令牌已全部清除，不遗留有效令牌文件 |

**隐私边界确认**：测试与截图全程未在文档或交付文件中记录用户的水鱼密码、Cookie、Import-Token、QQ 号、Authorization code、access_token 或 refresh_token 原文；文档截图昵称统一为「演示档案」。测试期间观察到的水鱼 `nickname` 字段属于接口响应，程序未将其写入本地档案昵称。

## 4. 三类 Windows x64 分发包冒烟测试（0.1.4 正式构建实机）

测试方法：`installer.exe /S /D=<隔离目录>` 静默安装 → 检查安装目录文件（`THIRD_PARTY_NOTICES.txt` 检查放在卸载**之前**）→ 设置独立 `MAIMAILAB_DB_PATH` 与 `WEBVIEW2_USER_DATA_FOLDER` 启动程序 → 13 秒后检查进程未退出、主窗口标题正确且 `Responding=true` → 关闭窗口 → 运行 `uninstall.exe /S` 卸载并检查主程序与许可文件已移除。测试全程串行执行，测后临时目录已安全清理。

| 包文件 | 文件大小 (B) | 安装/解压结果 | `WebView2Loader.dll` / `THIRD_PARTY_NOTICES.txt` / `LICENSE` | 启动 13s 后状态 | 卸载后清理 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| `MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe` | 4,648,870 | NSIS `/S` 退出码 `0` | DLL 存在；notices 在卸载前存在（231,746 B） | ✅ `MaimaiLab · 舞萌 DX 个人成绩实验室`，`Responding=True` | ✅ `maimai-lab.exe` 与 notices 均删除 | **PASS** |
| `MaimaiLab-v0.1.4-preview-windows-x64-machine-setup.exe` | 4,648,247 | NSIS `/S` 退出码 `0`（`/D=` 指定临时目录） | 同上 | ✅ 标题正确，`Responding=True` | ✅ 均删除 | **PASS** |
| `MaimaiLab-v0.1.4-preview-windows-x64-portable.zip` | 3,279,276 | 解压后运行 `MaimaiLab.exe` | DLL、notices、`LICENSE` 均存在 | ✅ 标题正确，`Responding=True` | 免安装直接删目录 | **PASS**（Python `zipfile` 与 Windows 解压核验 5 个文件：`MaimaiLab.exe` 6,427,648 B、`THIRD_PARTY_NOTICES.txt` 231,746 B、`WebView2Loader.dll` 160,880 B、`LICENSE` 1,079 B、`使用说明.txt` 1,668 B；UTF-8 BOM 正文首行 `MaimaiLab v0.1.4-preview 便携版…` 无乱码） |

补充说明：
- `THIRD_PARTY_NOTICES.txt` 本版换行归一为 LF（231,746 B，比 0.1.3 的 CRLF 版本 235,909 B 少 4,163 字节 `\r`，正好等于 4,163 行的换行符数；第三方许可正文内容未变）。
- 正式 release 二进制未开启远程调试端口；`Get-AuthenticodeSignature` 实测两个安装器均为 **`NotSigned`**（无代码签名证书，zip 无需签名）。

## 5. 环境风险与非代码问题记录（如实呈现）

1. **RTSS / 微星小飞机注入冲突**：Windows 事件日志显示本机 `msedgewebview2.exe` 曾崩溃在第三方模块 `RTSSHooks64.dll`，异常码 `0xc000041d`。本次 GUI 与安装包测试期间临时停止了 `MSIAfterburner`、`RTSS` 等进程，测试顺利完成后**已全部恢复运行**（恢复后 `MSIAfterburner`、`RTSS`、`RTSSHooksLoader64` 进程均存活且 `Responding=True`）。用户侧规避方法已写进 README、`WINDOWS_DISTRIBUTION.md` 和便携包 `使用说明.txt`。
2. **LXNS 域名直连网络问题**：本机直连 `maimai.lxns.net` 出现网络发送失败（0.1.3 点「在线刷新公共曲库」报 `error sending request for url (https://maimai.lxns.net/api/v0/maimai/song/list?notes=true)`，属本机网络/代理环境影响），因此 LXNS 公共曲库通过真实官方响应 JSON 文件本地导入验证（1,376 首 / 5,621 谱面落库通过）；建议普通用户如遇在线刷新失败同样改用本地 JSON 导入。水鱼域名（`auth.diving-fish.com`、`www.diving-fish.com`）在 Rust `reqwest`（rustls）下直连正常（发现文档与公共 `music_data` 均返回 HTTP 200）。

## 6. 最终交付文件 SHA256（0.1.4）

```text
de19614570eddd9b892a6a956135ec3c8dd08388eb96009551374b026d7d6fa7  MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe
9038b86268de2052169822e798fdf586e848de7459b13ff6dc350769c03dbd8a  MaimaiLab-v0.1.4-preview-windows-x64-machine-setup.exe
ed6403d67f23abd5a1ce8f950ebf51fa4c9ebd7960fde32ad32e74b378eccfc1  MaimaiLab-v0.1.4-preview-windows-x64-portable.zip
```

源码包 `MaimaiLab-v0.1.4-preview-source.zip` 的最终 SHA256 见交付目录 `SHA256SUMS.txt` 与《交付说明.md》（它们在源码包生成后写入最终值，避免包内文档包含自身压缩包哈希造成循环引用）。源码 ZIP 由 canonical `git archive` 直接导出，内容与仓库提交完全一致。

## 7. 被取代与已废止版本识别（不再作为首选分发）

- `v0.1.3-preview`（已被 v0.1.4 取代；原目录保留未动，哈希不变）：user `7b00636f3c6691d55fe6ab083fd57e6bbee9000e9b458b93383c94eb102b753a`、machine `3c98c3797b80e03b6102cd168b37fbc903d84a5c1cb9901bcae1f8c196f82a49`、portable `0b948624c43b85e943367d13bd8ddb5fb5d301a822ad6b15bf91d0e7973bbba1`、source `9969fa206e3098706079580bef544364c15fedf7251517f190d794916dffb3c6`。主要被取代原因：设置页误显 `0.1.2-preview` 与手动占位重导 UNIQUE 冲突/孤儿行边界。
- `v0.1.2-preview`（历史保留）：user `7f728f8d41575044e4124d1857d52621af853a68e696135da341409d6438125a`、machine `00cc32f1e1b17f98281b5bd43e65d1efe72beecbc5a70a391fd6ad0f8016a867`、portable `0ae4993b1203c52b4f0d66a6fd58c690f3f6a6ebfe895242811b6c2bd9e7e57b`、source `ffd7337debf3d69e32bd37b0567c61865412f4c0e157bb0c157fec2e04af9687`。
- `v0.1.0-preview`：user `a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99`、machine `d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9`、portable `9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb`、源码 `9d995c91fce309b0031472cca3a111850dec5522c21968f95a4a125bce0dd901`。存在二次启动重放建表 SQL 崩溃 P0 与 CSP IPC 拦截缺陷，旧文件保留在原目录未删除、未移动，仅供用户自行核对后清理。
- `v0.1.1-preview`：未对外发布的中间验证包，请勿使用。

## 8. 未覆盖项与遗留风险（不掩饰）

1. **代码签名与跨机分发信誉**：无 OV/EV 证书，其他电脑联网下载后的 SmartScreen 拦截概率未在多机实测；公司域控/AppLocker 环境拦截风险需管理员白名单处理。
2. **0.1.4 未重跑真号浏览器授权**：见第 3 节声明；OAuth 主流程沿用在 0.1.3 真号全链路实测通过的代码。
3. **LXNS 个人在线同步**：无用户真实 `X-User-Token` 授权，未做 LXNS 在线个人成绩拉取活测（水鱼真号在线活测已完成）。
4. **非管理员独立账户 perMachine UAC 交互**：本机 `perMachine` 冒烟使用 `/D=` 指定临时目录完成；未在另一个完全非管理员 Windows 登录会话下单独走 UAC 弹窗流程。
5. **长期令牌行为**：30 天 refresh token 自然到期未做真实 30 天等待测试（已实测过期 access token 自动刷新轮换与主动撤销）；水鱼每日配额打满后的 429 实机限流页面未刻意刷满测试（按官方错误码映射与文档提示处理）。
6. **令牌静态加密与平台覆盖**：`divingfish-oauth.json` 未使用 DPAPI 加密（依赖用户目录 ACL）；仅实测 Windows 11 x64 单台机器，Windows 10、Windows ARM64 与 macOS/Linux 桌面打包未做安装级验证。
7. **非阻塞 P2 观察项**：跨来源 CSV 与水鱼观察行并存（B50 不受影响）、多进程首启迁移 TOCTOU、崩溃遗留 `running` 状态、`latestSync` 未按档案过滤、跨档案 rebind 后他档案 `unknown` 分组暂至下次重算刷新、3 号补充的 3 处边界测试草稿等，留待下一常规迭代。

## 9. 参考依据链接

- 水鱼 OAuth 文档：<https://maimai.diving-fish.com/manual/docs/developer/oauth-api-document/>
- 水鱼查分器 API 文档：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- 水鱼 OAuth 迁移与快速上手：<https://maimai.diving-fish.com/manual/docs/developer/oauth-migration/>、<https://maimai.diving-fish.com/manual/docs/developer/oauth-quickstart/>
- LXNS API 文档：<https://maimai.lxns.net/docs/api/maimai>
- AWMC 规则指南：<https://wiki.awmc.team/guide/bot/advanced>
