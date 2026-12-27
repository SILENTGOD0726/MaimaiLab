# QA 报告 · v0.1.0-preview

- 测试日期：2026-12-28（UTC+8）
- 测试环境：云主机 Linux，Node `v22.24.0`、npm `10.9.9`、Git `2.34.1`、Rust `1.101.0`
- 测试对象：当前仓库源码与浏览器生产构建
- 结论：**前端生产构建、前端领域测试、Rust 可移植核心测试、SQLite 导入/去重/目标/设置流程已通过；完整 Tauri 桌面构建和 Windows NSIS 安装包未在本环境验证。**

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

1. 未在 Windows 上执行 `npm run tauri build`，未生成或验证 NSIS `.exe`，因此没有安装包 SHA256。
2. 未进行 Windows WebView2、安装路径、卸载、自动更新、代码签名和 SmartScreen 实测。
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
npm run tauri build
```

在缺少 GTK/WebKit 开发包的 Linux 服务器上，可先运行：

```bash
./scripts/verify_core.sh
```

该脚本只验证 Rust 可移植核心层，不能替代完整 Tauri 桌面构建。
