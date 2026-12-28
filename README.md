<div align="center">

<img src="docs/screenshots/maimailab-cover.svg" alt="MaimaiLab · 舞萌 DX 个人成绩实验室 · v1.0.0 正式公测" width="100%">

**打完看成绩，下次知道练哪首。**

![v1.0.0 公测](https://img.shields.io/badge/v1.0.0-正式公测-B38BFF?style=flat-square)
![Windows x64](https://img.shields.io/badge/Windows-x64-64DCE8?style=flat-square)
![MIT](https://img.shields.io/badge/License-MIT-72E3A7?style=flat-square)

[**下载 v1.0.0**](https://github.com/SILENTGOD0726/MaimaiLab/releases/tag/v1.0.0)　·　[快速上手](#快速上手)　·　[反馈问题](https://github.com/SILENTGOD0726/MaimaiLab/issues)

</div>

## 从成绩表到下一把

MaimaiLab 是为舞萌 DX 玩家做的本地成绩工作台。它把 **看 B50、挑推分目标、模拟进榜、安排练习** 放在同一个桌面应用里。

<p align="center"><img src="docs/screenshots/v0.2.0/03-b50-multisim.png" alt="B35、B15 与多目标推分模拟界面" width="95%"></p>

| 功能 | 打开就能做什么 |
| --- | --- |
| **B35 / B15** | 在一页看完整 50 张成绩卡和两组门槛，按谱面定位还有提升空间的成绩。 |
| **多目标推分模拟** | 把几首候选一起算，查看预计净增、进榜和掉榜明细。 |
| **曲库与训练计划** | 用外号、定数或难度找谱面，选稳妥、挑战或 AP / 101% 目标，把候选放进训练清单。 |
| **Rating 历史与逐判定** | 看真实记录生成的趋势。关键游玩可对照截图记下各类判定，留空项保持未知。 |
| **成绩卡工坊** | 导出 B50 总览或单曲 PNG，支持匿名、横版与竖版。 |
| **多档案与工作区备份** | 成绩按档案隔离，曲库共享。换机可一次恢复档案、逐判定、训练记录和 Rating 历史。 |

<details>
<summary>展开查看曲库、成绩卡和逐判定</summary>

| 曲库外号搜索 | B50 成绩卡 |
| --- | --- |
| <img src="docs/screenshots/v0.2.0/02-library-aliases.png" alt="用外号搜索曲库"> | <img src="docs/screenshots/v0.2.0/04-card-b50-50items.png" alt="B50 横版成绩卡"> |

<img src="docs/screenshots/v0.2.0/06-attempt-evidence.png" alt="截图对照逐判定录入" width="95%">

</details>

界面截图来自 v0.2.0 的合成演示档案，用于展示延续至公测版的核心功能。

## 快速上手

1. 到 [v1.0.0 Release](https://github.com/SILENTGOD0726/MaimaiLab/releases/tag/v1.0.0) 下载 Windows x64 安装包。便携版解压后运行 `MaimaiLab.exe`。需要 WebView2 运行时。
2. 第一次打开可先选 **使用合成演示数据**。准备导入自己的成绩时，建一个个人档案。
3. 进入 **导入管理**，连接水鱼，或导入已有 CSV / JSON。联网受限时可导入本地 LXNS 曲库和别名 JSON。
4. 去 **B50 模拟** 选几首候选，把想练的谱面加入计划。换机前在 **导入管理** 导出工作区备份，在新设备的首次启动界面恢复。

### 查分器和数据

- **水鱼查分器**支持官方 OAuth 只读授权。首次在浏览器授权，之后在应用里同步历史最佳成绩。真号验收来自 v0.1.3。
- **落雪咖啡屋 LXNS**支持公开曲库、别名与个人 Token 入口。个人 Token 的真号同步仍待验证，本机曾遇到网络连接失败。
- **隐私**方面，数据库保存在本机，备份排除令牌和原始截图。导出有匿名选项，分享前请留意备注内容。

## 公测反馈

**持续更新中，欢迎交流讨论。** 遇到安装、导入、同步或 B50 计算问题，欢迎在 [Issues](https://github.com/SILENTGOD0726/MaimaiLab/issues) 附上版本、Windows 版本、复现步骤和脱敏截图。应用包未签名，下载后可对照 Release 的 SHA-256 清单核验。截图录入目前为手动填写。

## 开发

Tauri 2 · Rust · React · TypeScript · SQLite。Windows 原生构建需要 WebView2 和 Rust/C++ 工具链。

```powershell
npm ci
npm run tauri dev
npm run typecheck
npm test
npm run build
```

[Windows 构建脚本](scripts/build-windows-packages.ps1) · [评分规则](docs/RATING_RULES.md) · [数据来源](docs/DATA_SOURCES.md) · [隐私](docs/PRIVACY.md) · [更新记录](CHANGELOG.md)

项目代码采用 [MIT License](LICENSE)，随包依赖声明见 [THIRD_PARTY_NOTICES](src-tauri/resources/THIRD_PARTY_NOTICES.txt)。MaimaiLab 为非官方社区工具，与 SEGA 无关联。
