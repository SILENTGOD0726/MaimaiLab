# Windows 分发说明 · v0.1.4-preview

更新时间：2026-12-28

## 1. 旧版废止与清理建议

**请勿再运行或分发以下旧包**：

1. `v0.1.0-preview`：存在“第二次启动重复执行建表 SQL 导致崩溃”的 P0 缺陷及 CSP IPC 拦截等问题。旧文件位于 `<Windows user directory>\Doubao\chats\2026-12-28\new-chat-15\deliverables\`（仅保留未删、不移动）：
   - user setup：`a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99`
   - machine setup：`d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9`
   - portable zip：`9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb`
   - 旧源码 zip：`9d995c91fce309b0031472cca3a111850dec5522c21968f95a4a125bce0dd901`
2. `v0.1.1-preview`：内部中间验证版，修复了二次启动与 IPC，但未包含水鱼 OAuth 正式接入，也未修复水鱼宴会场误判，不对外分发，统一以 v0.1.4-preview 取代。

> 历史版本说明：`v0.1.2-preview`（水鱼 OAuth 初版）已被 `v0.1.3-preview`（修 DX 偏移与断开竞态）取代，而 `v0.1.3-preview` 又因设置页误显 `0.1.2-preview` 及手动占位重导唯一键缺陷被本版 `v0.1.4-preview` 取代；`MaimaiLab-v0.1.2-preview` 与 `MaimaiLab-v0.1.3-preview` 原交付目录均保留未动、哈希不变，仅供历史对照，请勿再作为首选分发。

## 2. 产物选择与安装边界

| 文件 | 安装范围 | 管理员权限 | 适用情况 |
| --- | --- | --- | --- |
| `MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe` | 当前 Windows 用户（`currentUser`） | 通常不需要 | **个人电脑默认推荐** |
| `MaimaiLab-v0.1.4-preview-windows-x64-machine-setup.exe` | 整机所有用户（`perMachine`） | 需要 | 公用电脑或全账户软件分发 |
| `MaimaiLab-v0.1.4-preview-windows-x64-portable.zip` | 不安装，解压运行 `MaimaiLab.exe` | 不需要 | 临时试用；数据库仍默认写当前用户 `%LOCALAPPDATA%` |
| `MaimaiLab-v0.1.4-preview-source.zip` | 完整源码（不含 `node_modules`/`target`/`.git`/任何测试数据库或令牌） | 不需要 | 开发者自行构建审计 |

- 仅提供 **Windows x64** 原生构建；ARM64 Windows x64 模拟未实测，不支持 32 位 Windows。
- **安装目录内容**：安装器安装的主程序名是 **`maimai-lab.exe`**（不是 `MaimaiLab.exe`），同目录必定带 **`WebView2Loader.dll`**、**`THIRD_PARTY_NOTICES.txt`** 与 `uninstall.exe`。便携包内主程序命名为 `MaimaiLab.exe`，并附 `WebView2Loader.dll`、`THIRD_PARTY_NOTICES.txt`（231,746 B，UTF-8 LF 换行）、`LICENSE`、`使用说明.txt`（UTF-8 BOM，共 5 个文件）。
- **不要混装当前用户版与整机版**：两者 identifier 相同（`net.maimailab.desktop`），切换安装范围前先在“应用和功能”卸载旧版。卸载一般不删除 `%LOCALAPPDATA%` 数据目录，升级前建议关闭应用并额外复制 `.db` 或在应用内导出备份。
- 安装器含中英文语言选择、MIT 许可页、开始菜单项，并内嵌 WebView2 引导程序（目标机缺 WebView2 Runtime 时需联网下载，Win11 通常预装）。

## 3. 数据目录、迁移与令牌文件

```text
默认数据库：%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db
水鱼令牌：  %LOCALAPPDATA%\net.maimailab.desktop\maimailab\divingfish-oauth.json
```

- 从 `0.1.0-preview` 的 v1 schema 旧库首次启动 0.1.4-preview 时，会先在同目录生成 `maimailab-pre-0002-backup-*.db`（SQLite `VACUUM INTO` 一致性备份），再升级到 schema v2；升级只执行一次，后续反复关闭重开不重跑。
- **水鱼令牌安全边界**：`divingfish-oauth.json` 是明文 JSON（含 refresh_token），权限继承当前用户 `%LOCALAPPDATA%` 目录 ACL；不进入 SQLite、settings、备份或导出文件。卸载应用默认不会删除该文件，若不再需要水鱼同步，建议先在应用内点「断开并撤销授权」再卸载，或手动删除该文件。
- 便携包若想数据随 U 盘携带，启动前设置进程环境变量 `MAIMAILAB_DB_PATH=<目标路径>`（令牌也会保存在该数据库所在目录）。

## 4. 微星小飞机 / RTSS 钩子冲突（本机实测）

- 现象：在装有 MSI Afterburner（微星小飞机）与 RivaTuner Statistics Server（RTSS）的环境，若 RTSS 开启全局钩子注入，`msedgewebview2.exe` 可能崩溃在 **`RTSSHooks64.dll`**，异常码 **`0xc000041d`**（Windows 事件日志已实证）。
- 定性：第三方注入工具与 WebView2 运行时的兼容冲突，非 MaimaiLab 代码逻辑缺陷。本版未修改系统或 RTSS 配置。
- 规避：启动前暂时退出 Afterburner / RTSS，或在 RTSS 设置里把 `maimai-lab.exe`（或 `MaimaiLab.exe`）加入 Hook 排除/禁用检测列表；程序正常运行后可再开启监控软件。便携包内 `使用说明.txt` 也写明此方法。

## 5. 本版 SHA256（真实构建产物）

```text
de19614570eddd9b892a6a956135ec3c8dd08388eb96009551374b026d7d6fa7  MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe
9038b86268de2052169822e798fdf586e848de7459b13ff6dc350769c03dbd8a  MaimaiLab-v0.1.4-preview-windows-x64-machine-setup.exe
ed6403d67f23abd5a1ce8f950ebf51fa4c9ebd7960fde32ad32e74b378eccfc1  MaimaiLab-v0.1.4-preview-windows-x64-portable.zip
```

源码 ZIP 哈希见交付目录 `SHA256SUMS.txt`（源码 ZIP 内的本文档不写自身压缩包哈希，避免打包后内容改变哈希的循环引用）。三者大小分别为 4,648,870 B、4,648,247 B、3,279,276 B。

校验方法（PowerShell）：

```powershell
Get-FileHash .\MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

## 6. 代码签名与 SmartScreen（对“所有人可用”的现实限制）

所有安装包与主程序均为 **`NotSigned`**（无 OV/EV Authenticode 证书）：

- 联网下载后 Windows 可能提示“Windows 已保护你的电脑 / 未知发布者”。核对 SHA256 无误后，用户需自行点击“更多信息 → 仍要运行”，或右键属性解除锁定（`Unblock-File`）。
- **自签名证书导入用户受信任根目录不能让其他电脑默认信任**，本发布不采用自签名冒充正式签名。
- 公司域控、AppLocker/WDAC 或部分企业杀软可能直接拦截未签名程序；公开分发若要消除 SmartScreen 拦截，最终仍需采购 OV/EV 代码签名证书（EV 证书有成本与硬件要求，属于商业发布预算项）。
- 未配置自动更新，后续版本需手动下载校验覆盖安装。

## 7. 重新构建

推荐 MSVC 工具链（`rustup default stable-msvc`）：

```powershell
npm ci
npx tauri build --bundles nsis
npx tauri build --bundles nsis --config "{\"bundle\":{\"windows\":{\"nsis\":{\"installMode\":\"perMachine\"}}}}"
```

- NSIS 原始输出：`src-tauri/target/release/bundle/nsis/MaimaiLab_0.1.3-preview_x64-setup.exe`（每次构建会覆盖同名文件，请构建一个拷出一个）。
- 便携 ZIP：将 `src-tauri/target/release/maimai-lab.exe` 重命名为 `MaimaiLab.exe`，与 `src-tauri/resources/WebView2Loader.dll`、`src-tauri/resources/THIRD_PARTY_NOTICES.txt`、UTF-8 BOM 编码的 `使用说明.txt` 放在一起（共 4 个文件），使用支持 UTF-8 文件名标志的工具（如 Python `zipfile`）压缩，避免 PowerShell `Compress-Archive` 中文文件名乱码。

### 本项目构建机验证过的 GNU 工具链备注

本机无完整 MSVC C++ 工具链，实际使用 `x86_64-pc-windows-gnu` Rust + 新版 MinGW `ld` 与修复版 `libkernel32.a` 构建。该目标动态链接 `WebView2Loader.dll`（MSVC 一般静态链接），因此必须通过 `tauri.conf.json` 的 `bundle.resources` 将 `resources/WebView2Loader.dll` 映射到安装根目录（已配置并实测）。打包便携 ZIP 时从 `target/release/WebView2Loader.dll` 取同一份 DLL。Linux 核心测试用 `./scripts/verify_core.sh` 与 Windows `cargo test --lib` 双轨验证（GNU 下 `cdylib` 全量集成测试链接存在 `export ordinal too large` 限制）。
