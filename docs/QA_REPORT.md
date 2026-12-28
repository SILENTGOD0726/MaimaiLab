# MaimaiLab 质量保证报告（QA Report）· v0.1.2-preview

报告日期：**2026-12-28（UTC+8）**  
测试平台：Windows 11 x64 本机（MSI，微星小飞机/RTSS 存在环境）+ Linux 云主机核心测试环境  
被测版本：`0.1.2-preview`（Tauri 2 + Rust `x86_64-pc-windows-gnu` 构建的正式 release 二进制与 NSIS/ZIP 产物）

## 1. 总体结论

v0.1.2-preview 已通过代码级单测/集成测试、前端类型与单测、正式 release 二进制实机 GUI 测试、**真实水鱼 OAuth 全生命周期在线测试**与三类 Windows 分发包静默安装/运行/卸载冒烟。

在真机联调阶段发现并修复了 3 个只有真实环境才能暴露的缺陷（水鱼宴会场误判、便携包中文文件名乱码、Windows 子对话框焦点绑定与 NSIS DLL 检查），全部完成回归验证。旧 `v0.1.0-preview`（P0 二次启动崩溃）和中间版 `v0.1.1-preview` 已正式声明废止。

## 2. 自动化测试结果汇总

| 测试层级 | 命令 / 方式 | 结果 | 说明 |
| --- | --- | --- | --- |
| 前端类型检查 | `npm run typecheck`（`tsc --noEmit`） | ✅ 通过 | Windows 与 Linux 均通过，0 error |
| 前端单元测试 | `vitest run` / `npm test -- --run` | ✅ 13 / 13 通过 | 含新增 `src/services/divingfishReport.test.ts`（2 项：宴会场计数消息与错误提示格式化） |
| Linux Rust 核心测试 | `./scripts/verify_core.sh` | ✅ 6 + 12 = 18 / 18 通过 | 6 项评分/解析单测 + 12 项 `db_flow` 集成测试（第 12 项为新增 `divingfish_sync_excludes_utage_and_is_idempotent`） |
| Windows Rust 库单测 | `cargo test --lib`（release 同源代码） | ✅ 11 / 11 通过 | 含 `divingfish.rs` 4 项（RFC 7636 S256 向量交叉验证、真实 TCP 回环回调成功与 `/favicon.ico`、CSRF `state` 不符拒绝、`error` 回调分支、状态接口不含令牌字段）及 `db.rs` 新增水会场/幂等 DB 单测 |
| 前端生产构建 | `npx tauri build` 内置 `vite build` | ✅ 通过 | release 产物内含最终打包前端资源 |

> 测试工具链说明：Windows GNU 目标链接 `cdylib` 的全量 `cargo test` 集成测试二进制会报 `export ordinal too large: 114473`（GNU 链接器限制），故 Windows 使用 `cargo test --lib`（链接 rlib 测试二进制）运行 11 项单测，Linux 使用 `verify_core.sh` 运行 12 项跨模块集成测试；两者代码哈希一致。修改后的 `db.rs`（SHA256 前 16 位 `83b37866c1c63cd8`）、`divingfish.rs`（`8f9da345573977bf`）、`App.tsx`（`04ddc8c33cd3d4a0`）在 Windows 构建副本与 VM canonical 仓库已核对 SHA256 完全一致。

## 3. 水鱼 OAuth 真实账号在线全链路实测（正式 release 程序）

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

| 包文件 | 文件大小 (B) | 安装/解压结果 | `WebView2Loader.dll` 同目录 | 启动 13s 后状态 | 卸载后 `exe` 清理 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| `…-user-setup.exe` | 4,618,730 | NSIS `/S` 退出码 `0` | ✅ 存在（映射正确） | ✅ `MaimaiLab · 舞萌 DX 个人成绩实验室`，`Responding=True` | ✅ 已删除（`uninstall.exe` 正常） | **PASS** |
| `…-machine-setup.exe` | 4,619,186 | NSIS `/S` 退出码 `0`（`/D=` 指定目录） | ✅ 存在 | ✅ 标题正确，`Responding=True` | ✅ 已删除 | **PASS** |
| `…-portable.zip` | 3,224,703 | 解压后运行 `MaimaiLab.exe` | ✅ 存在 | ✅ 标题正确，`Responding=True` | 免安装直接删目录 | **PASS**（重打 UTF-8 zip 后已用 `Expand-Archive` 验证 `使用说明.txt` 文件名正确无乱码） |

补充说明：

- 便携包首次用 PowerShell `Compress-Archive` 打包时 `使用说明.txt` 解压名乱码，改用 Python `zipfile` 重打（zip 内仅 4 个文件：`LICENSE`、`MaimaiLab.exe`、`WebView2Loader.dll`、`使用说明.txt`），二进制内容不变、zip 容器 SHA256 随之更新，表中已写入**最终重打后**的真实 SHA256。
- 正式 release 二进制未开启远程调试端口（Wry 覆盖外部浏览器参数），不存在遗留 CDP 端口暴露风险。
- `Get-AuthenticodeSignature` 实测全部为 **`NotSigned`**。

## 5. 环境风险与非代码问题记录（如实呈现）

1. **RTSS / 微星小飞机注入冲突**：Windows 事件日志显示本机 `msedgewebview2.exe` 曾崩溃在第三方模块 `RTSSHooks64.dll`，异常码 `0xc000041d`。本次 GUI 与安装包测试期间临时停止了 `MSIAfterburner`、`RTSS` 等进程，测试顺利完成后**已全部恢复运行**（恢复后 `MSIAfterburner`、`RTSS`、`RTSSHooksLoader64` 进程均存活且 `Responding=True`）。用户侧规避方法已写进 README、`WINDOWS_DISTRIBUTION.md` 和便携包 `使用说明.txt`。
2. **LXNS 域名直连 TLS 问题**：本机 Node/curl 直连 `maimai.lxns.net` 出现 TLS 握手失败（本机网络/代理环境差异），因此 LXNS 公共曲库通过真实官方响应 JSON 文件本地导入验证（5,621 谱面通过）。水鱼域名（`auth.diving-fish.com`、`www.diving-fish.com`）在 Rust `reqwest`（rustls）下直连正常（发现文档与公共 `music_data` 均返回 HTTP 200）。

## 6. 最终交付文件 SHA256

```text
7f728f8d41575044e4124d1857d52621af853a68e696135da341409d6438125a  MaimaiLab-v0.1.2-preview-windows-x64-user-setup.exe
00cc32f1e1b17f98281b5bd43e65d1efe72beecbc5a70a391fd6ad0f8016a867  MaimaiLab-v0.1.2-preview-windows-x64-machine-setup.exe
0ae4993b1203c52b4f0d66a6fd58c690f3f6a6ebfe895242811b6c2bd9e7e57b  MaimaiLab-v0.1.2-preview-windows-x64-portable.zip
```

源码包 `MaimaiLab-v0.1.2-preview-source.zip` 的最终 SHA256 见交付目录 `SHA256SUMS.txt` 与 `交付说明.md`（两者在源码包生成后写入最终值）。仓库 canonical 文档与源码包内容一致。

## 7. 已废止版本识别（禁止分发）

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
