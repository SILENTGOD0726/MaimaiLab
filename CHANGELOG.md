# Changelog

本项目版本号遵循预览阶段实际完成度；日期为 UTC+8。

## 0.1.0-preview — 2026-12-28

### 新增

- Tauri 2 + Rust + React 18 + TypeScript + Vite 桌面应用骨架。
- SQLite 初始化 migration，覆盖档案、曲库、谱面、成绩、同步、目标、设置、Rating 快照等核心实体。
- 合成演示模式与浏览器 localStorage 预览适配。
- CSV/JSON 导入模板、字段别名、BOM 处理、逐行结果、内容哈希去重和未知谱面计数。
- 曲库筛选、成绩列表、B35/B15 卡片、达成率模拟器、练习分析、训练计划和 JSON 备份/CSV 导出。
- 离线 Canvas 成绩卡生成与 1080×1350 PNG 导出。
- LXNS 公共曲库刷新、个人成绩同步命令和进程内 Token 策略。
- 设置页主题、游戏版本、公共联网和匿名导出选项持久化。
- Rust 评分领域测试、SQLite 导入/去重/目标/设置集成测试和前端 Vitest 用例。
- `scripts/verify_core.sh` 无 GTK 依赖核心验证脚本。
- 产品、架构、数据源、评分规则、隐私、UI、QA 和交接文档。
- 五张生产构建浏览器走查截图。
- GitHub Actions 前端与 Rust 检查工作流。
- Windows x64 NSIS 安装包实机构建，以及静默安装、启动建库和卸载冒烟记录。
- 当前用户安装包、整机所有用户安装包、免安装 ZIP 三种 Windows 分发产物。
- 中英文安装界面、语言选择器、MIT 许可页、开始菜单文件夹和内嵌 WebView2 引导程序。
- `docs/WINDOWS_DISTRIBUTION.md` Windows 分发、数据目录、校验值和代码签名说明。

### 修复

- 修复 `get_bundle` 未将 `DbError` 转换为 Tauri command 所需 `String` 错误类型的 Windows 完整构建错误。

### 已知未完成

- Windows 安装包尚未进行商业代码签名和 SmartScreen 信誉验证。
- 水鱼 OAuth/PKCE、真实 OCR、Windows 凭据存储、DXRating 标签和完整别名映射尚未完成。
- Rating 历史快照表尚未在同步流程中写入；总览曲线为近期单曲 Rating 观测。
- 未完成真实账号授权联调、大数据量性能基准、多 Windows 版本兼容和自动更新验收。
