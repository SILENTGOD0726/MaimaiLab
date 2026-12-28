# QA 报告 · v0.1.0-preview

- 测试日期：2026-12-28（UTC+8）
- Linux 验证环境：云主机，Node `v22.24.0`、npm `10.9.9`、Git `2.34.1`、Rust `1.101.0`
- Windows 打包环境：MSI 实机，PowerShell `7.6.4`、Node `v22.23.2`、npm `10.9.8`、Rust `1.101.0 stable-x86_64-pc-windows-gnu`、WebView2 `159.0.4402.78`
- 测试对象：当前仓库源码、浏览器生产构建、Windows release 主程序与 NSIS 安装包
- 结论：**前端测试/构建、Rust 可移植核心与 SQLite 流程、Windows Tauri release 构建、NSIS 静默安装/启动/卸载冒烟均已通过。安装包未做商业代码签名，SmartScreen 首次运行提示仍需代码签名证书或用户手动确认。**

## 1. 已执行命令与结果

### 1.1 前端

在项目根目录执行：

```bash
npm ci
npm run typecheck
npm test
npm run build
```

结果：

- TypeScript 类型检查通过。
- Vitest：`5 passed`。
- Vite 生产构建通过。
- 最后一次构建产物：
  - `dist/assets/index-*.css`：约 `13.12 kB`
  - `dist/assets/index-*.js`：约 `201.37 kB`（gzip 后约 `66.63 kB`）

构建有一条 Vite 混合静态/动态导入 chunk 提示，来自设置页对浏览器清理逻辑的动态导入；不影响构建成功和运行。当前未配置 ESLint，因此没有声称 `npm run lint` 已通过。

### 1.2 Rust 格式与核心测试

执行：

```bash
cd src-tauri
cargo fmt
cargo fmt --check
```

结果：通过。

由于当前 Linux 环境缺少 Tauri GUI 系统开发库，直接在 `src-tauri` 执行完整：

```bash
cargo test
```

在 `gdk-sys` 构建阶段失败，关键错误为：

```text
Package gdk-3.0 was not found
```

这是操作系统级 GTK/WebKit 开发依赖缺失，不是评分领域测试或 SQLite 测试断言失败。未在未获确认的情况下安装系统级软件包。

为真实验证不依赖 GUI 的 Rust 代码，仓库提供可复现脚本：

```bash
./scripts/verify_core.sh
```

该脚本在临时 Cargo 工程中通过 `#[path]` 编译仓库实际的：

- `src-tauri/src/domain/rating.rs`
- `src-tauri/src/import_export/parse.rs`
- `src-tauri/src/providers/mod.rs`
- `src-tauri/src/db.rs`

最终结果：

```text
running 4 tests
test domain::rating::tests::computes_public_examples ... ok
test domain::rating::tests::parses_exact_decimal_without_float_error ... ok
test domain::rating::tests::limits_groups_and_deduplicates_charts ... ok
test domain::rating::tests::unknown_group_is_not_guessed_from_chart_type ... ok

test result: ok. 4 passed; 0 failed

running 1 test
test demo_import_duplicate_goal_and_settings_flow ... ok

test result: ok. 1 passed; 0 failed
```

数据库集成测试覆盖：

1. 演示库生成 50 条成绩。
2. B35 为 35 条、B15 为 15 条。
3. 新 CSV 风格记录可插入；未匹配曲库的谱面计入 `unresolvedCharts`。
4. 同一原始记录再次导入被哈希去重，返回 `duplicates=1`。
5. 练习目标可新增并更新为完成。
6. 设置可更新并重新读取。

### 1.3 Windows Tauri release 与安装包

在 MSI 实机从源码压缩包重新解压后执行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`，均通过；Vitest 为 `5 passed`。

Windows 首次完整构建暴露并修复了一个真实命令层类型错误：`get_bundle` 直接返回 `Result<Value, DbError>`，与 Tauri command 要求的 `Result<Value, String>` 不一致。已改为 `Ok(db::bundle(&conn)?)`。该问题未被 Linux `verify_core.sh` 覆盖，因为该脚本只编译可移植核心模块，不编译 `commands.rs`。

打包机原有 GNU 工具链为 GCC `8.1.0` / Binutils `2.30`，还出现两类环境问题：

1. 旧导入库把 `WaitOnAddress`、`WakeByAddressAll`、`WakeByAddressSingle` 错误挂到当前系统 `KERNEL32.dll`，最小 Rust 程序返回 `STATUS_ENTRYPOINT_NOT_FOUND`。使用指向 `api-ms-win-core-synch-l1-2-0.dll` 的修正导入库后，最小程序恢复运行。
2. 旧 Binutils 链接新版 Rust proc-macro 时出现访问冲突和 `.drectve` 兼容警告。从 MSYS2 官方 HTTPS 仓库提取 GNU Binutils `2.47.20260726` 及运行依赖，并通过 `PATH`/`-B` 优先使用新 `ld` 后，完整 Tauri release 构建通过。

Tauri CLI 自动下载 NSIS 时，GitHub release 资源域名连接超时。改为在可访问 GitHub 的环境下载以下官方文件，并核对其 SHA1 与 Tauri CLI 内嵌值一致后放入 `%LOCALAPPDATA%\tauri\NSIS`：

- `nsis-3.zip`：SHA1 `057e83c7d82462ec394af76c87d06733605543d4`
- `nsis_tauri_utils.dll`（`nsis_tauri_utils-v0.4.1`）：SHA1 `f99a50209a345185a84d34d0e5f66d04c75ff52f`

首轮最小 NSIS 产物：

- 安装包：`MaimaiLab_0.1.0-preview_x64-setup.exe`
- 大小：`2,470,574` 字节
- SHA256：`b76cbf404db3fb4268c4bc1da2f7cb462859434ef3af05502fde7affd9b8b97a`
- 独立主程序：`maimai-lab.exe`，`5,886,976` 字节
- Authenticode：`NotSigned`（未配置代码签名证书，属预期状态）

分发增强后的最终产物：

| 产物 | 大小（字节） | SHA256 |
| --- | ---: | --- |
| `MaimaiLab-v0.1.0-preview-windows-x64-user-setup.exe` | 4,368,520 | `a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99` |
| `MaimaiLab-v0.1.0-preview-windows-x64-machine-setup.exe` | 4,368,680 | `d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9` |
| `MaimaiLab-v0.1.0-preview-windows-x64-portable.zip` | 2,973,990 | `9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb` |

增强配置包括：

- 当前用户版默认安装到用户目录，不需要管理员权限。
- 整机版通过 `--config` 将 `bundle.windows.nsis.installMode` 覆盖为 `perMachine`，面向整机所有账户，安装时需要管理员权限。
- NSIS 语言包含简体中文和英文，并显示语言选择器。
- 加入 MIT 许可页、统一开始菜单文件夹 `MaimaiLab`。
- WebView2 使用 `embedBootstrapper`，安装包内嵌微软引导程序；在缺少 WebView2 的机器上仍需联网完成运行时安装。完全离线安装需改用约 127 MB 级的 `offlineInstaller` 模式，本次未采用。
- 免安装 ZIP 内含 `MaimaiLab.exe`、LICENSE 和中文使用说明；数据库仍写入 `%LOCALAPPDATA%\net.maimailab.desktop`，不是随 EXE 迁移数据库的严格 U 盘便携版。

安装后冒烟：

1. 直接启动 release 主程序，进程保持响应，工作集约 `89.3 MB`，WebView2 用户数据目录和 SQLite 数据库均创建。
2. 数据库路径为 `%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db`。
3. 首轮 NSIS 包使用静默参数 `/S /D=<隔离目录>` 安装、启动和卸载成功。
4. 分发增强后的 `user-setup.exe` 与 `machine-setup.exe` 均分别完成静默安装、安装目录内应用启动和静默卸载，退出码为 `0`，卸载后隔离目录被清除。
5. 免安装 ZIP 解压后的 `MaimaiLab.exe` 启动验证通过。

以上是本机 x64 安装/启动/卸载冒烟，不代表覆盖所有 Windows 版本、ARM64 原生构建、32 位系统、杀毒软件、企业权限策略或自动更新链路。安装包未进行商业代码签名，SmartScreen 与企业信誉仍需受信任证书和下载量积累；不能用自签名证书伪装成公开可信发布者。

## 2. 浏览器走查与截图

使用生产构建 `npm run preview` 和本机 Chromium 自动进入演示模式，访问主要路由并检查页面错误。未捕获到页面 JavaScript 异常。

保留截图：

- [`screenshots/overview.png`](screenshots/overview.png)：总览、Rating 卡片、近期单曲 Rating 观测、增量建议、B35/B15 速览。
- [`screenshots/b50-simulator.png`](screenshots/b50-simulator.png)：B50 列表与达成率模拟器。
- [`screenshots/import.png`](screenshots/import.png)：CSV/JSON 导入管理。
- [`screenshots/card-workshop.png`](screenshots/card-workshop.png)：Canvas 成绩卡工坊。
- [`screenshots/b50-960x640.png`](screenshots/b50-960x640.png)：最小窗口尺寸 `960×640` 下的 B50 页面。

这些截图来自 **React 浏览器预览模式（localStorage）**，用于检查布局和交互，不等同于 Tauri Windows 桌面安装包截图，也不代表 SQLite 桌面性能测试。

## 3. 公共数据源连通性抽查

2026-12-28 对无需个人凭据的公共接口进行了只读请求：

- LXNS 曲库：`GET https://maimai.lxns.net/api/v0/maimai/song/list?notes=true`
  - HTTP 200；响应约 1.49 MB；`songs` 长度 1376；首条数据包含 `id=8`、`title=True Love Song` 和谱面 notes 字段。
- LXNS 别名：`GET https://maimai.lxns.net/api/v0/maimai/alias/list`
  - HTTP 200；响应约 77 KB；顶层包含 `aliases`。
- 水鱼曲库：`GET https://www.diving-fish.com/api/maimaidxprober/music_data`
  - HTTP 200；响应约 947 KB；顶层为数组，字段包含 `id/title/type/ds/level/cids/charts`。

未使用、未记录、未伪造任何个人 Token、好友码、OAuth 授权或私有成绩接口响应。LXNS 个人成绩同步、水鱼 OAuth/PKCE 仍属于需要用户授权和真实账号联调的功能。

## 4. 评分规则抽查

已用公开算例验证：

- 定数 14.7：
  - `100.5000%` → 单曲 Rating `330`
  - `100.0000%` → `317`
  - `99.5000%` → `308`
- 精确边界 `100.4999%` 系数为 `22.2`；定数 13.7 时结果为 `305`。

达成率在前后端均以 `percent × 10000` 整数保存，避免二进制浮点边界误差。B35/B15 分组未知的谱面不根据 SD/DX 类型猜测，也不进入正式总分。

社区资料中“CiRCLE 后 AP/AP+ 单曲 Rating +1”等版本规则仍需按国服当前版本复核；演示数据和 UI 已保留该不确定性提示。

## 5. 未完成或未验证项

以下事项**没有**被标记为完成：

1. 安装包尚未做商业代码签名，未购买/配置 EV/OV 证书，因此未验证 SmartScreen 信誉积累；首次运行可能出现未知发布者提示。
2. 已在一台 Windows 实机验证 WebView2、隔离目录静默安装、启动、建库和卸载；尚未覆盖多 Windows 版本、普通权限/受控文件夹、杀毒软件拦截、自动更新和大规模真实数据长期稳定性。
3. 未完成水鱼 OAuth/PKCE、DXRating 标签接入、真实 OCR、Windows Credential Manager/DPAPI。
4. 未完成大数据量虚拟滚动、SQL 分页、10 万条成绩导入耗时和长时间稳定性基准。
5. `rating_snapshots` / `b50_items` 表已建立，但尚未在每次同步后写入历史快照；总览曲线是近期单曲 Rating 观测，不是真实历史总 Rating 曲线。
6. LXNS 别名接口已验证可访问，但别名搜索/映射同步尚未完整接入 UI。
7. 未进行真实玩家数据导入、真实账号授权同步或国服当前版本规则的人工最终确认。

## 6. 复现实验建议

在具备 Tauri 系统依赖的 Windows/macOS/Linux 上：

```bash
npm ci
npm run typecheck
npm test
npm run build
cd src-tauri
cargo fmt --check
cargo test
```

Windows 安装包：

```powershell
npm ci
npm run tauri build
```

正常推荐使用最新 MSVC Build Tools + Windows SDK，或完整安装最新版 MSYS2 `mingw-w64-x86_64-gcc` 工具链。本次打包机存在旧版 MinGW/GNU Binutils 兼容问题，使用了独立提取的新版 `ld` 和 API-set 导入库修正；这些是本机环境修复，不是应用源码自身的构建依赖。若使用现代工具链仍复现旧 `WaitOnAddress` 导入错误，应优先升级 MinGW-w64，而不是长期保留临时导入库补丁。

NSIS 首次构建需要 Tauri CLI 下载官方 NSIS 与 `nsis_tauri_utils.dll`；离线或 GitHub 资源域名受限时，可按上文 SHA1 校验后放入 `%LOCALAPPDATA%\tauri\NSIS`。

在缺少 GTK/WebKit 开发包的 Linux 服务器上，可先运行：

```bash
./scripts/verify_core.sh
```

该脚本只验证 Rust 可移植核心层，不能替代完整 Tauri 桌面构建。
