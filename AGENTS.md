# AGENTS.md · MaimaiLab 协作约束

本文件约束后续 AI Agent 或开发者在本仓库的修改方式。Codex 接手请先阅读交接包根目录的 `HANDOFF.md`（若直接在仓库根目录工作，先读 `docs/HANDOFF.md`）。

## 产品底线

1. 这是离线优先的舞萌 DX 个人成绩管理工具，不是外挂、抓包工具或账号共享服务。
2. 不实现机台通信、微信内嵌接口拦截、凭据窃取、验证码绕过或未授权私有数据访问。
3. 没有真实授权和联调证据时，不得声称私有 API、OAuth、OCR、Windows 安装包或代码签名已经完成。
4. 浏览器 localStorage 模式只用于 UI 预览；不得将其描述为 Tauri + SQLite 桌面验收。
5. 演示数据必须明确标记为合成数据，并与真实用户档案隔离。

## 评分与数据正确性

1. 达成率使用整数 `achievement_bp`：`100.5000%` 存为 `1_005_000`；禁止用浮点作为权威存储或边界判断。
2. 定数使用 `constant_x10`：`14.7` 存为 `147`。
3. B35/B15 按版本规则独立排序；未知新旧组、缺定数或缺分组的谱面不得猜测进入正式总分。SD/DX 是谱面类型，不是新旧曲分组依据。
4. 同一谱面 B50 只取最佳成绩，但原始成绩观察必须保留，不能用聚合结果覆盖导入历史。
5. `judgments.note_type` 只允许小写 `'total','tap','hold','slide','touch','break'`；未填的判定项必须写 SQL `NULL` 不得补 `0`；`FAST/LATE` 单独统计，不计入基础判定合计。
6. 重复导入使用稳定内容哈希去重；未知谱面进入未解析/待映射状态，不能静默绑定到相似歌曲。
7. 版本规则、AP/AP+ 加成、B35/B15 边界若来自社区资料，必须在 UI 或文档中标注待国服版本复核。

## 隐私与安全

1. LXNS 个人 Token 只允许保存在进程内存，不得写入 SQLite、设置表、日志、导出文件、错误信息或 Git。
2. 水鱼 OAuth 令牌只写入数据目录旁的 `divingfish-oauth.json`（与数据库同目录），严禁提交进 Git；导出默认匿名化。
3. CSP 只允许应用自身资源、data/blob 图片以及明确使用的公共 API 域名（见 `src-tauri/tauri.conf.json`）。
4. 不提交 `node_modules/`、`dist/`、`src-tauri/target/`、`.env`、数据库（`*.db`/`*.db-wal`/`*.db-shm`）、真实成绩导出或个人截图。

## 工程要求

1. 修改前端后至少运行：
   ```powershell
   npm run typecheck
   npm test
   npm run build
   ```
2. 具备完整 Rust/Tauri 桌面依赖时，运行 `cd src-tauri; cargo test --lib`（v0.2.0 实测 21/21 通过；`--offline` 在有本地 cargo 缓存的机器上可用）。
3. 不通过删除测试、放宽断言或 mock 掉真实数据库流程来制造绿色结果。
4. 新增页面必须同时考虑 1440×900 主窗口和 960×640 最小窗口；避免固定宽度导致关键操作不可见。
5. 不引入重型 UI/图表库仅为实现简单组件；当前图表为手写 SVG / Canvas，保持包体和离线能力可控。
6. 数据库结构变更必须新增 migration（现有 `0001_init.sql`、`0002_reliable_sync_and_groups.sql`、`0003_v020_product.sql`），不得直接修改已发布 migration 后假设用户库可重建。
7. 交付说明必须区分“已实测”“代码已实现但未用真实账号验证”“仅路线图”三类状态。

## Windows 打包注意（2026-12-28 实测修正）

1. **标准路径**可用 Node 20+、Rust MSVC（`stable-x86_64-pc-windows-msvc`）、Visual Studio C++ Build Tools、WebView2。
2. **本仓库原开发机（MSI）实际使用 `stable-x86_64-pc-windows-gnu` 工具链**，需设置 `%USERPROFILE%\.cargo\bin` 与专用 MinGW binutils / 补丁 `libkernel32.a`（否则报链接错）。不要在这台机器上盲跑直接 `cargo build`（会连带 cdylib 触发 MinGW `export ordinal too large`），统一用 `npx tauri build` 或参数化脚本 `scripts/build-windows-packages.ps1`。
3. 整机版与当前用户版 NSIS 产物文件名相同（`MaimaiLab_0.2.0-preview_x64-setup.exe`），每次构建后必须立即复制改名，避免被下一次覆盖。
4. 未实际生成 NSIS 产物前，不提供安装包 SHA256；每次重编后更新 `docs/WINDOWS_DISTRIBUTION.md` 中的哈希。
5. 未签名安装包的 SmartScreen 提示应如实说明（`NotSigned`），不得指导用户关闭系统安全机制。
