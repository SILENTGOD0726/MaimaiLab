# MaimaiLab · 舞萌 DX 个人成绩实验室

> 离线优先、本地数据库驱动的舞萌 DX 个人成绩分析工作台。  
> **非官方项目**，与 SEGA、舞萌 DX 官方团队及任何查分器服务无隶属、授权或合作关系；不使用官方 Logo、曲绘、音频或游戏资源。

当前版本：**0.1.0-preview**。目标是先交付可运行的本地垂直切片和可交接源码，而不是声称已经实现所有商业查分器能力。

## 已实现的 v0.1 能力

- Tauri 2 + Rust + React 18 + TypeScript + Vite 工程骨架。
- SQLite schema 与迁移：档案、Provider、曲库/谱面/定数版本、成绩观察、练习目标、同步记录、Rating 快照等表。
- 明确隔离的**合成演示模式**，不会与真实档案混合。
- CSV/JSON 导入：UTF-8 BOM、字段别名、逐行错误、重复哈希、未知谱面隔离、手动录入。
- 曲库筛选、成绩表、B35/B15 卡片、Rating 模拟器、练习分析、训练计划、JSON 备份/CSV 导出。
- 离线 Canvas 成绩卡工坊，可导出 1080×1350 PNG。
- LXNS 公共曲库刷新和个人只读 Token 同步的 Rust 命令；Token 不持久化。
- 浏览器预览模式使用 localStorage，仅用于 UI/前端验证；**正式桌面数据路径是 Tauri + SQLite**。

## 快速运行

### 前端开发 / 浏览器预览

```bash
npm ci
npm run dev
```

打开终端输出的 `http://127.0.0.1:1420`。浏览器模式会明确显示“浏览器预览 · localStorage”，不能作为 Windows 桌面安装包验收。

### Tauri 桌面开发

Windows 10/11 x64 需安装：

- Node.js 20+ 与 npm
- Rust stable（MSVC 工具链）
- Visual Studio C++ Build Tools
- WebView2 Runtime（Windows 11 通常自带）

```powershell
npm ci
npm run tauri dev
```

### Windows 安装包

```powershell
npm run tauri build
```

产物位于：

```text
src-tauri/target/release/bundle/nsis/MaimaiLab_0.1.0-preview_x64-setup.exe
```

v0.1.0-preview 提供三种 Windows x64 分发产物，并已在同一台 Windows 实机完成启动、静默安装和卸载冒烟：

| 产物 | 适用场景 | SHA256 |
| --- | --- | --- |
| `MaimaiLab-v0.1.0-preview-windows-x64-user-setup.exe` | 当前用户安装，通常不需要管理员权限 | `a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99` |
| `MaimaiLab-v0.1.0-preview-windows-x64-machine-setup.exe` | 安装到整机，供所有 Windows 账户使用，需要管理员权限 | `d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9` |
| `MaimaiLab-v0.1.0-preview-windows-x64-portable.zip` | 免安装解压运行；数据仍在当前用户目录 | `9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb` |

安装器包含简体中文/英文语言选择、MIT 许可页和 WebView2 引导程序。完整工具链排障、产物大小和测试记录见 [`docs/QA_REPORT.md`](docs/QA_REPORT.md)，分发与签名限制见 [`docs/WINDOWS_DISTRIBUTION.md`](docs/WINDOWS_DISTRIBUTION.md)。

这些产物尚未进行商业代码签名，首次运行可能出现未知发布者或 SmartScreen 提示；不要通过关闭系统安全机制来绕过风险。自签名证书不能让公开用户的 Windows 自动信任应用。

## 测试与质量命令

```bash
npm run typecheck
npm test
npm run build

# 缺少 GTK/WebKit 系统开发库时，可先验证 Rust 评分、解析和 SQLite 核心层
./scripts/verify_core.sh

# 具备完整 Tauri 桌面依赖时：
cd src-tauri
cargo fmt --check
cargo test
```

当前实际执行结果、已知阻断和浏览器截图见 [`docs/QA_REPORT.md`](docs/QA_REPORT.md)。交接入口见 [`docs/HANDOFF.md`](docs/HANDOFF.md)。

## 界面预览（合成演示数据）

| 总览 | B50 模拟器 |
| --- | --- |
| ![总览](docs/screenshots/overview.png) | ![B50](docs/screenshots/b50-simulator.png) |

| 导入管理 | 成绩卡工坊 |
| --- | --- |
| ![导入](docs/screenshots/import.png) | ![成绩卡](docs/screenshots/card-workshop.png) |

以上为浏览器生产构建截图；Windows 安装、启动和数据库初始化冒烟结果见 QA 报告。

## 数据来源与隐私

- LXNS 落雪咖啡屋：<https://maimai.lxns.net/docs/api/maimai>
- Diving-Fish 水鱼：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- 所有个人数据仅保存在本机应用数据目录；默认无遥测。
- 不抓取机台、不拦截微信/查分器凭据、不绕过公开性或登录限制、不向第三方服务器上传 Token。
- LXNS Token v0.1 只保存在进程内存；Windows Credential Manager/DPAPI 持久化是后续任务。

详见 [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md)、[`docs/PRIVACY.md`](docs/PRIVACY.md)。

## 目录

```text
src/                    React UI、前端领域模型、CSV 与浏览器预览适配
src-tauri/src/          Rust 命令、SQLite、Rating 领域、Provider、导入解析
src-tauri/migrations/   数据库迁移
docs/                   产品、架构、数据源、规则、QA、交接文档
public/templates/       CSV/JSON 导入模板
tests/fixtures/         测试样本
scripts/                图标与构建辅助脚本
```

## 已知边界

1. 国服当前版本的 B35/B15 新旧曲分界、AP 奖励和定数更新必须按官方/可靠来源复核；版本未知时程序标记“未知”，不根据 SD/DX 类型猜分组。
2. 没有逐判定数据时，不输出“某手法很差”或 BREAK CP 命中率结论。
3. Diving-Fish 新 OAuth/PKCE、真实 OCR、第二来源完整映射、虚拟滚动和 Windows 安装包签名尚未完成。
4. 演示曲名、艺术家和成绩均为合成数据，不包含真实玩家账号、好友码或私人记录。

## 许可

本项目自有代码与原创几何图标以 MIT 许可发布，见 [`LICENSE`](LICENSE)。第三方服务名称、接口数据格式和可能的第三方资产权利归各自权利人所有；见 [`NOTICE`](NOTICE)。
