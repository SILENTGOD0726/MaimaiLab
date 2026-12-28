# 交接说明 · MaimaiLab v0.2.0-preview

更新时间：2026-12-28

## 1. 当前目标与完成度

本仓库是按上传的产品需求文档实现的 **Tauri 2 + Rust + React/TypeScript + SQLite 离线优先桌面应用预览版**，不是静态 HTML 原型。

当前已经有：

- 可运行的 React 前端和浏览器 localStorage 预览适配。
- Tauri command、Rust SQLite migration、演示数据、导入去重、目标和设置持久化。
- B35/B15、Rating 模拟、曲库/成绩/计划/分析/导入/成绩卡/设置等主要页面。
- 前端测试、Rust 核心测试脚本、CI 配置、导入模板、测试样本和 QA 截图。
- Windows release 主程序、NSIS 安装包、安装包 SHA256 和本机安装/启动/卸载冒烟记录。
- README、产品、架构、数据源、评分规则、隐私、UI、QA 文档。

Windows 已产出当前用户安装包、整机安装包和免安装 ZIP，并在 MSI 实机完成启动、静默安装/卸载冒烟；但**未做商业代码签名**，不能声称已通过 SmartScreen 信誉、所有 Windows 版本或自动更新验收。详见 [`QA_REPORT.md`](QA_REPORT.md) 与 [`WINDOWS_DISTRIBUTION.md`](WINDOWS_DISTRIBUTION.md)。

## 2. 目录地图

```text
MaimaiLab/
├─ package.json / package-lock.json
├─ vite.config.ts / tsconfig.json
├─ index.html
├─ public/templates/              CSV/JSON 模板
├─ src/
│  ├─ main.tsx
│  ├─ styles.css                  深色/浅色主题与响应式布局
│  ├─ app/App.tsx                 路由、首启、Toast、主题挂载
│  ├─ components/ui.tsx           通用组件和手写 SVG 图表
│  ├─ domain/
│  │  ├─ types.ts
│  │  ├─ rating.ts                前端评分/B50/模拟
│  │  └─ rating.test.ts
│  ├─ services/
│  │  ├─ api.ts                   Tauri invoke / webStore 双适配
│  │  ├─ csv.ts
│  │  └─ webStore.ts              浏览器预览 localStorage
│  └─ pages/
│     ├─ CorePages.tsx            总览/曲库/成绩/B50
│     └─ WorkPages.tsx            分析/计划/导入/成绩卡/设置
├─ src-tauri/
│  ├─ Cargo.toml / Cargo.lock
│  ├─ tauri.conf.json
│  ├─ capabilities/default.json
│  ├─ migrations/0001_init.sql
│  ├─ icons/
│  └─ src/
│     ├─ main.rs / lib.rs         Tauri 启动、command 注册
│     ├─ commands.rs              IPC 命令层
│     ├─ db.rs                    SQLite、演示种子、导入事务、查询聚合
│     ├─ domain/rating.rs         Rust 评分/B50/模拟
│     ├─ import_export/parse.rs   CSV/JSON 字段与达成率解析
│     ├─ providers/mod.rs         LXNS HTTP 客户端
│     └─ auth/mod.rs              Token 内存策略说明
├─ tests/fixtures/
├─ scripts/
│  ├─ generate_icons.py
│  └─ verify_core.sh              无 GTK 时验证 Rust 核心和 SQLite
├─ docs/
│  ├─ PRODUCT.md
│  ├─ ARCHITECTURE.md
│  ├─ DATA_SOURCES.md
│  ├─ RATING_RULES.md
│  ├─ PRIVACY.md
│  ├─ UI_GUIDE.md
│  ├─ QA_REPORT.md
│  ├─ WINDOWS_DISTRIBUTION.md
│  ├─ HANDOFF.md
│  └─ screenshots/
└─ .github/workflows/ci.yml
```

## 3. 本地运行

### 浏览器 UI

```bash
npm ci
npm run dev
```

浏览器模式使用 localStorage，界面会显示“浏览器预览 · localStorage”。该模式适合 UI 开发，不代表桌面 SQLite 验收。

### Tauri 开发

Windows 需 Node 20+、Rust MSVC、Visual Studio C++ Build Tools、WebView2：

```powershell
npm ci
npm run tauri dev
```

### Windows 打包

推荐使用最新 MSVC Build Tools + Windows SDK，或完整的现代 MSYS2 MinGW-w64 工具链：

```powershell
npm ci
npm run tauri build
```

NSIS 产物位于：

```text
src-tauri\target\release\bundle\nsis\MaimaiLab_0.2.0-preview_x64-setup.exe
```

分发增强版包含：

- 当前用户安装包 SHA256：`a4ca71a0a1918177624e06de112a08c1c198a27787fc76ddc995a6c7d101fc99`
- 整机安装包 SHA256：`d20a1141be028ba34d341427ac2da0aebe8aae0f027b36d41cac6fb3a5175ad9`
- 免安装 ZIP SHA256：`9796e5b8577462ae6d74b59f144fc19685ba683dcd357877e40ec38d0fe43dbb`

整机版通过 `--config` 覆盖 `installMode=perMachine`；安装器含中英文语言选择、许可页和 WebView2 引导。完整说明见 [`WINDOWS_DISTRIBUTION.md`](WINDOWS_DISTRIBUTION.md)。

打包机旧 MinGW/Binutils 与 Tauri 自动下载 NSIS 的网络问题、文件 SHA1 和处理方式见 QA 报告。不要把临时 API-set 导入库补丁误认为应用运行时依赖；正常升级工具链后应优先使用标准环境。

## 4. 测试入口

```bash
npm run typecheck
npm test
npm run build
./scripts/verify_core.sh
```

完整 Rust/Tauri 测试：

```bash
cd src-tauri
cargo fmt --check
cargo test
```

当前云主机完整 `cargo test` 会因缺少 `gdk-3.0.pc` 失败；`verify_core.sh` 只挂载可移植 Rust 模块并使用 bundled SQLite，因此可验证领域和数据库逻辑，但不编译 Tauri command 层的 GUI 依赖。

## 5. 下一阶段建议切入顺序

1. **Windows 分发加固**
   - 已完成当前用户安装包、整机安装包、免安装 ZIP，以及一台 Windows 实机的启动、静默安装/卸载冒烟。
   - 后续若公开分发，应配置 OV/EV 代码签名、验证 SmartScreen、补充自动更新签名与多 Windows 版本测试；当前安装包为未签名预览产物。
   - 为 `commands.rs` 增加可在 Windows/Linux 编译的 command 层测试，避免 `get_bundle` 这类 `DbError`/`String` 转换错误再次只在完整 Tauri 构建中暴露。

2. **Tauri 命令层补测与评分统一**
   - `simulate_target` 已在 Rust 领域层实现并有测试，但尚未暴露为 command；当前 UI 模拟器调用 TypeScript 版本。
   - 增加 `simulate_target` command，让桌面端计算统一走 Rust，前端只做展示。

3. **真实导入联调**
   - 用用户授权导出的 CSV/JSON 样本核对表头、日期、难度、定数、FC/FS、重复哈希。
   - 未知谱面进入待映射队列，不要静默创建错误谱面。

4. **LXNS 个人同步**
   - 接入内存 Token 输入和 `sync_lxns_scores`；处理 401/403/429。
   - 不把 Token 写入 SQLite、设置表、日志、导出文件或错误上报。
   - 后续再实现 Windows Credential Manager/DPAPI。

5. **历史 Rating 快照**
   - 同步成功后写 `rating_snapshots` 和 `b50_items`；总览曲线切换为真实总 Rating 历史。
   - 当前“近期单曲 Rating 观测”文案必须保留，避免把 B50 替换误画成历史进步。

6. **别名和谱面映射**
   - 公共别名接口已探测：`/maimai/alias/list`。
   - 将别名落入 `song_aliases`，曲库搜索和导入匹配使用别名表。

7. **大数据量性能**
   - 成绩表和 B50 列表改分页/虚拟滚动；为游玩时间、谱面 ID、达成率、Rating 增加符合查询模式的索引。
   - 用 1 万、5 万、10 万条合成数据测导入事务和查询耗时。

8. **水鱼 OAuth/PKCE 与 OCR**
   - 水鱼旧 Developer Token 端点按需求资料计划停止；不要新增旧 Token 集成。
   - OCR 需保留原图、识别置信度、人工校正和证据记录，不能把识别结果当作用户确认成绩。

## 6. 关键设计约束

- 达成率使用 `achievement_bp` 整数（`100.5000% = 1_005_000`），定数使用 `constant_x10`（`14.7 = 147`）。
- B35/B15 分组未知时不进入正式总分；SD/DX 是谱面类型，不是新旧组依据。
- 同一 chart 只保留最佳成绩用于 B50；原始成绩观察不物理删除。
- 演示数据必须与真实档案隔离，清空演示不能删除用户真实数据。
- 未授权私有接口不能伪造成功响应；未实现的 OAuth、OCR、安装包签名必须在 UI/文档中标记为未完成。
- 不使用官方 Logo、曲绘、音频或游戏资源；当前图标为脚本生成的原创几何图形。

## 7. 数据与隐私

Windows 正式数据库预期位于：

```text
%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db
```

导出 JSON/CSV 前应执行匿名化，移除昵称、好友码、本地绝对路径、Token 和同步凭据。详见 `docs/PRIVACY.md`。

## 8. Git 交接

建议提交前排除：

```text
node_modules/
dist/
src-tauri/target/
*.db
*.sqlite
.env
导出文件
临时截图/日志
```

当前 `.gitignore` 已覆盖主要构建产物和本地数据库。`docs/screenshots/` 是有意保留的 QA 合成界面截图。
