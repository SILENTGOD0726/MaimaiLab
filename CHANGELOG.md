# Changelog

## 1.0.0 — 正式公测

- 新增工作区备份，支持恢复所有档案、曲库、逐判定、训练记录和 Rating 历史。
- 修复旧备份重复导入与未知格式误报成功的问题。
- 提供 Windows x64 公测包，欢迎反馈同步、安装与日常使用体验。

## 0.2.0-preview — 2026-12-28

### 交付前视觉微调

- 成绩卡工坊：B50 汇总条改为左标签大数字同行 + 右双行垂直居中布局，横版 B35/B15 改为左右对称等宽等高大格（单格约 173px），消除文字压线与宽度不齐。

### 新增
- **多档案**：顶栏档案下拉切换与新建档案；新增迁移 `0003_v020_product.sql`（`app_state` 持久化当前档案指针），切换后导入/水鱼同步/手动录入均落到当前档案；多档案隔离单测覆盖。
- **真实总 Rating 快照曲线**：6 类成绩变更入口自动写入 `rating_snapshots` 与 `b50_items`（同秒同总分去重，空档案不写假 0 点）；总览页挂载 `RatingHistoryChart` 展示真实历史与当前总分。
- **推分与模拟**：三模式推荐（稳妥/挑战/AP、4/8 首一键清单、锁定/隐藏）、多目标模拟器（支持别名/全半角/多词搜索添加、默认 +0.5% 目标与“填入末位提分示例”快捷按钮）。
- **曲库**：完整多维 `LibraryExplorer`（全半角/多词/别名/定数/BPM/已打/谱师筛选）+ 官方 LXNS 别名导入与在线刷新；`bundle.charts` 合并返回本地别名数组。
- **成绩卡工坊**：完整 50 格 B50 网格 + 单曲卡 × 3 种尺寸（1080×1350 / 1080×1920 / 1920×1080）× 2 主题（深色/金色）。
- **B35/B15 同屏**：B50 页默认全部同屏显示 35+15 张真实卡片及组内小计/末位门槛，替换旧版互藏 tab。
- **截图对照与逐判定录入**：`record_attempt` 事务写入 `play_sessions`/`play_attempts`/`judgments`，未填项保持 SQL NULL，高分才写 `score_observations`，仅记录截图 basename；`attempt_judgment_summary` 汇总在练习分析页展示；附带本地截图预览（OCR 明示未启用）。
- **LXNS 网络韧性**：原生 reqwest 支持 Windows 系统代理解析与系统代理→直连自动回退（`connect_timeout` 8s、详细错误链 `{e:#}`）；原生失败后前端在尊重 `allowRemoteCatalog` 开关前提下尝试 WebView2 fetch 回退；两路均失败给出代理规则与本地 JSON 兜底指引。
- 新增 6+1 个 Tauri 命令（`switch_profile`、`create_profile`、`record_attempt`、`import_aliases_data`、`refresh_lxns_aliases`、`attempt_judgment_summary`）。

### 修复与维护
- 版本标签统一升至 `0.2.0-preview`（`src/version.ts`、`package.json`、`Cargo.toml`、`tauri.conf.json`、UA 与第三方声明、README、capabilities 描述）。
- 清理 README 中残留的 `0.1.0-preview` 文件名、旧哈希与水鱼 OAuth“未完成”过时描述。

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
