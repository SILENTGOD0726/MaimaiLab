# 隐私与数据安全

更新日期：**2026-12-28**（对应 v0.1.3-preview）

## 1. 数据存储与便携说明

- 桌面默认数据库：`%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db`。
- 环境变量 `MAIMAILAB_DB_PATH` 可覆盖默认路径（用于隔离测试或自定义位置）；水鱼令牌文件固定存放在**数据库所在目录**下的 `divingfish-oauth.json`，因此自定义 `MAIMAILAB_DB_PATH` 时两者一起迁移。
- **免安装 ZIP 不是“数据库随解压目录走”的严格便携版**：默认仍写 `%LOCALAPPDATA%`。数据库 v1→v2 迁移前自动生成 `maimailab-pre-0002-backup-<时间戳>.db` 快照备份，权限继承所在目录。

## 2. 两类凭据的区别（重要）

### LXNS 个人 API Token —— 零持久化

- 用户在界面输入后仅通过 `X-User-Token` Header 发往 `https://maimai.lxns.net` 单次同步请求；**不写 SQLite、不写 settings、不写备份/导出、不写日志或 localStorage**。关闭应用后需重新输入。

### 水鱼 OAuth 令牌 —— 独立文件持久化、不进数据库/备份/前端

- 仅通过官方 OAuth 授权码 + PKCE S256 获得，范围只有只读 `openid prober.records.read`。**绝不索取水鱼密码、Cookie、JWT 或 Import-Token**，程序不具备上传或修改水鱼成绩的权限。
- 本地令牌文件：`divingfish-oauth.json`，包含 `access_token`、`refresh_token`、`expires_at`、`saved_at`、`scope`。经二进制扫描实测，**SQLite 数据库文件中不含 access_token 或 refresh_token 字节**；`export_backup` 导出 JSON 不含任何水鱼令牌字段；前端状态命令仅返回 `connected`/`accessTokenValid`/`expiresAt`/`scope`/`hasRefreshToken`/`busy`，前端永远拿不到原始 token 字符串。
- **明文存储风险如实告知**：`divingfish-oauth.json` 目前是**未加密的本地 JSON 文件**（未使用 Windows DPAPI 或 Credential Manager 加密），安全性依赖 Windows 用户账户目录 ACL 保护。请勿共享系统账户，也不要把该文件或整个 `%LOCALAPPDATA%\net.maimailab.desktop` 目录打包发给别人或上传到网盘公开链接。若怀疑泄露，到水鱼查分器授权管理页撤销授权并在本应用点「断开并撤销授权」。
- **主动撤销**：点击「断开并撤销授权」时，后端进入 `busy` 互斥并持 `token_lock`，**先删除本地 `divingfish-oauth.json` 及残留 `.tmp` 文件，再尽力请求水鱼 `revoke` 端点撤销远端令牌**；即使断网或撤销接口失败，本机令牌也已清除，界面恢复未连接并弹出说明。已同步到本地数据库的 1,908 条等历史成绩**保留不删**（成绩属于你自己的本地记录）。注意 Access Token 为无状态令牌，官方机制下最长约 15 分钟自然失效；Refresh Token 服务端撤销已实测立即返回 `invalid_grant` 失效。

## 3. 网络请求与开关范围

- 无遥测、无自动轮询、无崩溃上报、无后台定时同步。联网仅在用户主动点击时发生：
  - `GET https://maimai.lxns.net/api/v0/maimai/song/list?notes=true`（公共曲库刷新）：受 `allowRemoteCatalog` 开关约束。
  - `GET https://maimai.lxns.net/api/v0/user/maimai/player/scores`（LXNS 个人同步）：用户明确点击主动发起，不受公共曲库开关拦截。
  - 水鱼 OAuth：授权发现/换票/刷新/撤销固定连接 `https://auth.diving-fish.com`（含 `/.well-known/openid-configuration`、`/oauth/token`、`/oauth/revoke`），拉分固定连接 `https://www.diving-fish.com/api/maimaidxprober/player/records`；不会把令牌发给上述两个域名以外的服务器。另外点击授权会调起本机浏览器访问水鱼授权页（系统外部浏览器进程，非程序内嵌 HTTP 子进程联网）。
- 桌面 Rust HTTP 客户端使用固定常量主机 URL，不接受前端传入任意 URL，避免 SSRF。生产 CSP 实测为 `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ipc: http://ipc.localhost https://maimai.lxns.net`（外部水鱼 HTTP 全在 Rust 后端发出，前端仅走 Tauri IPC）。

## 4. 导出、匿名与还原

- 导出通过 `tauri-plugin-dialog` 原生保存对话框由用户选定路径后后端写入，不调用 PowerShell/cmd 等外部 shell；取消返回未保存。
- `anonymizeExports=true`（默认）时导出 JSON 的 `profile.displayName = null`；本地昵称不变。**边界**：不自动改写用户在练习目标 `notes`/`tags` 中手写的隐私文字，也不清除游玩时间和曲名；公开分享前请自行检查 JSON 内容。成绩卡支持匿名导出选项。
- CSV 导出对以 `= + - @` 开头的文本加前导单引号缓解公式注入。
- 备份还原严格模式：任一行非法即整体回滚，不写入半截结果；普通导入则合法行提交、错误行在 `report.errors` 明示。

## v0.1.3 断开授权与本地数据加固补充

- **断开授权竞态消除**：断开操作与同步/授权共用 `busy` 互斥与 `token_lock`，防止“用户在同步途中点断开，后台令牌刷新把新 refresh_token 写回磁盘”的复活竞态。
- **先删本地、再远端撤销**：进入断开流程后先删除本机 `divingfish-oauth.json`（及任何残留 `.tmp`），再尽力调用官方 revoke 接口；即使电脑离线或服务端超时，本机令牌文件也已立即清除。本地已同步的 1,908 条成绩观察保留不删。
- **令牌文件不入库也不入版本库**：`divingfish-oauth.json` 与 `.tmp` 已加入 `.gitignore`；实测水鱼 access_token 与 refresh_token 字节均不出现在 SQLite 数据库文件内。
- **随包许可证声明**：安装包与便携包新增 `THIRD_PARTY_NOTICES.txt`，仅包含开源组件许可证信息，不含任何用户数据。
