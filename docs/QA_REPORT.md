# MaimaiLab 质量保证报告（QA Report）· v0.1.3-preview

报告日期：**2026-12-28（UTC+8）**  
测试平台：Windows 11 x64 本机（MSI，微星小飞机/RTSS 存在环境）+ Linux 云主机核心测试环境  
被测版本：`0.1.3-preview`（Tauri 2 + Rust `x86_64-pc-windows-gnu` 构建的正式 release 二进制与 NSIS/ZIP 产物）

## 1. 总体结论

v0.1.3-preview 在 v0.1.2 基础上，针对 6 路代码审计中经逐行核实为真的缺陷完成修复，并通过代码级单测/集成测试、前端类型与单测、三类 Windows 分发包静默安装/运行/卸载与文件级冒烟，以及 **0.1.3 正式 release 二进制在真实水鱼账号上的 OAuth 授权、拉分对齐、断开撤销全链路复测**。旧 `v0.1.0-preview` 与中间版 `v0.1.1-preview` 继续废止，`v0.1.2-preview` 被本版取代（其原目录保留未动）。

### 审计条目裁决摘要（主线独立核实，未盲信辅助报告）
- **误报/0.1.2 已修好而不返工（3 项）**：① 宴会场 `utage_count += 1` 后仍 INSERT —— 现行代码早已 `return Ok(())` 提前跳过，实测 `1908 + 38 = 1946` 证明；② `App.tsx` 显示 `v0.1.1-preview` —— 现行已为新版号；③ `PRIVACY.md` 仍写 Token 不持久化 —— v0.1.2 已重写明确路径与 ACL 风险。
- **核实为真并已在本版修复**：DX `song_id` +10000 偏移漏配、`>=100000` 宴会区段兜底、`unresolved` 未扣除回填、`divingfish_disconnect` 断开竞态（先删本地后 revoke + 互斥锁）、rebind 跨命名空间与占位标题问题、脏行/`null` song_id/负 dxScore 防御、手动导入同名异曲误绑与 `external_event_id` 去重缺漏、`providers` 非演示库未预播种、前端来源筛选缺“水鱼”与第三方许可证文件未随包分发等。
- **记录为已知限制、本版不大改**：跨来源 CSV 与水鱼观察行并存（B50 不受影响）、多进程首启迁移 TOCTOU、崩溃遗留 `running` 状态、`latestSync` 未按档案过滤等 P2/P3 项（详见 `CHANGELOG.md` 0.1.3 节）。

## 2. 自动化测试结果汇总

| 测试层级 | 命令 / 方式 | 结果 | 说明 |
| --- | --- | --- | --- |
| 前端类型检查 | `npm run typecheck`（`tsc --noEmit`） | ✅ 通过 | Windows 与 Linux 均通过，0 error |
| 前端单元测试 | `vitest run` / `npm test -- --run` | ✅ 13 / 13 通过 | 含新增 `src/services/divingfishReport.test.ts`（2 项：宴会场计数消息与错误提示格式化） |
| Linux Rust 核心测试 | `./scripts/verify_core.sh` | ✅ 8 + 12 = 20 / 20 通过 | 8 项库内单测 + 12 项 `db_flow` 集成测试（含宴会场排除幂等、rebind 占位标题回填） |
| Windows Rust 库单测 | `cargo test --lib`（release 同源代码） | ✅ 14 / 14 通过 | 在 11 项基础上新增：`disconnect_removes_token_and_tmp_files_offline`、`divingfish_dx_offset_utage_namespace_and_dirty_rows`、`manual_import_same_title_multiple_songs_is_not_misbound` |
| 前端生产构建 | `npx tauri build` 内置 `vite build` | ✅ 通过 | release 产物内含最终打包前端资源 |

> 测试工具链说明：Windows GNU 目标链接 `cdylib` 的全量 `cargo test` 集成测试二进制会报 `export ordinal too large: 114473`（GNU 链接器限制），故 Windows 使用 `cargo test --lib`（链接 rlib 测试二进制）运行 14 项单测，Linux 使用 `verify_core.sh` 运行 12 项跨模块集成测试；两者代码哈希一致。最终 `src-tauri/src/db.rs` 由 VM 修复占位标题 rebind 后传回 Windows 构建树再跑 `cargo test --lib`（14/14）并构建正式包，保证两端测试与出包代码一致。

## 3. v0.1.3 正式 release 二进制真号 OAuth 复测（本轮执行）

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

## 4. 三类 Windows x64 分发包冒烟测试（实机）

测试方法：`installer.exe /S /D=<无空格隔离目录>` 静默安装 → 检查安装目录文件 → 设置独立 `MAIMAILAB_DB_PATH` 启动安装后的程序 → 13 秒后检查进程未退出、主窗口标题正确且 `Responding=true` → 关闭窗口 → 运行 `uninstall.exe /S` 卸载并检查主程序已移除。测试全程串行执行，避免共享默认 WebView2 用户目录冲突。

| 包文件 | 文件大小 (B) | 安装/解压结果 | `WebView2Loader.dll` 与 `THIRD_PARTY_NOTICES.txt` | 启动 13s 后状态 | 卸载后 `exe` 清理 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| `…-user-setup.exe` | 4,647,489 | NSIS `/S` 退出码 `0` | ✅ 均存在（notices 235,909 B） | ✅ `MaimaiLab · 舞萌 DX 个人成绩实验室`，`Responding=True` | ✅ 已删除（`uninstall.exe` 正常） | **PASS** |
| `…-machine-setup.exe` | 4,647,225 | NSIS `/S` 退出码 `0`（`/D=` 指定目录） | ✅ 均存在 | ✅ 标题正确，`Responding=True` | ✅ 均已删除 | **PASS** |
| `…-portable.zip` | 3,266,069 | 解压后运行 `MaimaiLab.exe` | ✅ 均存在 | ✅ 标题正确，`Responding=True` | 免安装直接删目录 | **PASS**（Python `zipfile` 解压校验 4 个文件名与 UTF-8 BOM `使用说明.txt` 正文完整无乱码） |

补充说明：

- 0.1.3 便携包用 Python `zipfile` 打包（zip 内恰 4 个文件：`MaimaiLab.exe`、`THIRD_PARTY_NOTICES.txt`、`WebView2Loader.dll`、`使用说明.txt`），并额外在安装后用脚本复核了卸载前 `THIRD_PARTY_NOTICES.txt`（235,909 B）在 user/machine 安装目录均存在、卸载后与主程序一同删除（首次冒烟附加脚本因卸载后才检查文件及误用 Windows PowerShell 5.1 解析无 BOM 中文路径产生假阴性，改用 pwsh 7 + Python 复验全部通过）。
- 正式 release 二进制未开启远程调试端口（Wry 覆盖外部浏览器参数），不存在遗留 CDP 端口暴露风险。
- `Get-AuthenticodeSignature` 实测全部为 **`NotSigned`**。

## 5. 环境风险与非代码问题记录（如实呈现）

1. **RTSS / 微星小飞机注入冲突**：Windows 事件日志显示本机 `msedgewebview2.exe` 曾崩溃在第三方模块 `RTSSHooks64.dll`，异常码 `0xc000041d`。本次 GUI 与安装包测试期间临时停止了 `MSIAfterburner`、`RTSS` 等进程，测试顺利完成后**已全部恢复运行**（恢复后 `MSIAfterburner`、`RTSS`、`RTSSHooksLoader64` 进程均存活且 `Responding=True`）。用户侧规避方法已写进 README、`WINDOWS_DISTRIBUTION.md` 和便携包 `使用说明.txt`。
2. **LXNS 域名直连网络问题**：本机直连 `maimai.lxns.net` 出现网络发送失败（0.1.3 点「在线刷新公共曲库」报 `error sending request for url (https://maimai.lxns.net/api/v0/maimai/song/list?notes=true)`，属本机网络/代理环境影响），因此 LXNS 公共曲库通过真实官方响应 JSON 文件本地导入验证（1,376 首 / 5,621 谱面落库通过）；建议普通用户如遇在线刷新失败同样改用本地 JSON 导入。水鱼域名（`auth.diving-fish.com`、`www.diving-fish.com`）在 Rust `reqwest`（rustls）下直连正常（发现文档与公共 `music_data` 均返回 HTTP 200）。

## 6. 最终交付文件 SHA256

```text
7b00636f3c6691d55fe6ab083fd57e6bbee9000e9b458b93383c94eb102b753a  MaimaiLab-v0.1.2-preview-windows-x64-user-setup.exe
3c98c3797b80e03b6102cd168b37fbc903d84a5c1cb9901bcae1f8c196f82a49  MaimaiLab-v0.1.2-preview-windows-x64-machine-setup.exe
0b948624c43b85e943367d13bd8ddb5fb5d301a822ad6b15bf91d0e7973bbba1  MaimaiLab-v0.1.2-preview-windows-x64-portable.zip
```

源码包 `MaimaiLab-v0.1.3-preview-source.zip` 的最终 SHA256 见交付目录 `SHA256SUMS.txt` 与 `交付说明.md`（两者在源码包生成后写入最终值）。仓库 canonical 文档与源码包内容一致。

## 7. 被取代与已废止版本识别（不再分发）

- `v0.1.2-preview`（已被 v0.1.3 取代；原目录保留未动，哈希不变）：user `7f728f8d41575044e4124d1857d52621af853a68e696135da341409d6438125a`、machine `00cc32f1e1b17f98281b5bd43e65d1efe72beecbc5a70a391fd6ad0f8016a867`、portable `0ae4993b1203c52b4f0d66a6fd58c690f3f6a6ebfe895242811b6c2bd9e7e57b`、source `ffd7337debf3d69e32bd37b0567c61865412f4c0e157bb0c157fec2e04af9687`。

- `v0.1.0-preview`：user `a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99`、machine `d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9`、portable `9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb`、源码 `9d995c91fce309b0031472cca3a111850dec5522c21968f95a4a125bce0dd901`。存在二次启动重放建表 SQL 崩溃 P0 与 CSP IPC 拦截缺陷，旧文件保留在原目录未删除、未移动，仅供用户自行核对后清理。
- `v0.1.1-preview`：未对外发布的中间验证包（在临时构建目录中，未拷入任何交付目录），无正式对外哈希，请勿使用。

## 8. 未覆盖项与遗留风险（不掩饰）

1. **代码签名与跨机分发信誉**：无 OV/EV 证书，其他电脑联网下载后的 SmartScreen 拦截概率未在多机实测；公司域控/AppLocker 环境拦截风险需管理员白名单处理。
2. **LXNS 个人在线同步**：无用户真实 `X-User-Token` 授权，未做在线个人成绩拉取活测（只做了水鱼的真实在线活测）。
3. **非管理员独立账户 perMachine UAC 交互**：本机 `perMachine` 冒烟使用 `/D=` 指定临时目录完成；未在另一个完全非管理员 Windows 登录会话下单独走 UAC 弹窗流程。
4. **长期令牌行为**：30 天 refresh token 自然到期未做真实 30 天等待测试（已实测过期 access token 自动刷新轮换与主动撤销）；水鱼每日配额打满后的 429 实机限流页面未刻意刷满测试（按官方错误码映射与文档提示处理）。
5. **令牌静态加密与平台覆盖**：`divingfish-oauth.json` 未使用 DPAPI 加密；仅实测 Windows 11 x64 单台机器，Windows 10、Windows ARM64 与 macOS/Linux 桌面打包未做安装级验证。

## 9. 参考依据链接

- 水鱼 OAuth 文档：<https://maimai.diving-fish.com/manual/docs/developer/oauth-api-document/>
- 水鱼查分器 API 文档：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- 水鱼 OAuth 迁移与快速上手：<https://maimai.diving-fish.com/manual/docs/developer/oauth-migration/>、<https://maimai.diving-fish.com/manual/docs/developer/oauth-quickstart/>
- LXNS API 文档：<https://maimai.lxns.net/docs/api/maimai>
- AWMC 规则指南：<https://wiki.awmc.team/guide/bot/advanced>
- maimai Rating 参考：<https://silentblue.remywiki.com/maimai_DX:Rating>、<https://gamerch.com/maimai/533647>
- DXRating 开源仓库与站点：<https://github.com/gekichumai/dxrating>、<https://dxrating.net/rating>
