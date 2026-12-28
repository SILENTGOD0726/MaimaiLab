# 交接说明 · MaimaiLab v0.2.0-preview（已核正）

更新时间：2026-12-28  
基线代码提交：`c48521158f61eadd7c160edc38a0f300a330d8a6`（本分支在此之上仅追加了文档修正、`.gitattributes` 与构建脚本，未改业务代码）

## 1. 当前目标与完成度

本仓库是按原始 PRD 实现的 **Tauri 2 + Rust + React/TypeScript + SQLite 离线优先桌面应用预览版**。

v0.2.0 已完成并实测（详见交付包 `QA_REPORT.md`）：

- 完整 B35(35) + B15(15) 共 50 首同屏，B50 只取同 chart 最佳。
- 曲库官方 LXNS 别名入库（`aliases` 表，经 `song_external_ids` 反查 `songs.id`）、外号/全半角/多词 AND/多维筛选、本地 JSON 离线导入与多通道在线拉取回退。
- 多目标 B50 模拟（多目标、目标达成率、FC 目标、净增 Rating 与进榜/掉榜明细）。
- 总 Rating 真实快照曲线（6 条路径写 `rating_snapshots`，不伪造历史点）与三模式推分（稳妥/挑战/AP-101%）。
- 成绩卡工坊：B50 50 格（横版 1920×1080 左右 B35/B15 等宽网格）与单曲 1080×1350 渲染导出。
- 截图对照逐判定录入：写 `play_sessions`/`play_attempts`/`judgments`，未填项保持 SQL `NULL`，`attempt_judgment_summary` 与练习分析页汇总。
- 多档案新建与切换（顶栏下拉框，`app_settings['app_state']['active_profile_id']` 显式指针），档案间成绩隔离、公共曲库共享。
- 水鱼官方 OAuth PKCE S256 只读同步（0.1.3 已在真实账号验证；0.2.0 E2E 用合成数据未触碰真实令牌）。
- 3 类正式 Windows 包（user NSIS、machine NSIS、5 文件便携 zip）构建并通过实机安装/启动/静默卸载冒烟；**未做商业代码签名（`NotSigned`）**。

## 2. 目录地图（已按真实文件树核对）

```text
MaimaiLab/
├─ package.json / package-lock.json
├─ vite.config.ts / tsconfig.json / index.html
├─ AGENTS.md                      AI 协作者约束（含评分整数、NULL 判定、GNU 打包注意）
├─ public/templates/              CSV/JSON 模板
├─ src/
│  ├─ main.tsx / styles.css / version.ts
│  ├─ app/App.tsx                 顶栏档案切换、导航、首启、Toast、主题挂载
│  ├─ components/ui.tsx           通用组件和手写 SVG 图表
│  ├─ domain/
│  │  ├─ types.ts                 核心领域类型
│  │  ├─ rating.ts                前端评分/B50/模拟基础函数
│  │  └─ rating.test.ts
│  ├─ features/                   v0.2.0 新增独立功能模块（各自带 *.test.ts）
│  │  ├─ library/                 searchEngine.ts, LibraryExplorer.tsx
│  │  ├─ recommend/               recommendEngine.ts, RecommendBoard.tsx
│  │  ├─ b50/                     multiSimEngine.ts, MultiSimPanel.tsx, RatingHistoryChart.tsx
│  │  ├─ cardStudio/              cardRenderer.ts, CardStudioPanel.tsx
│  │  └─ evidence/                attemptEvidenceTypes.ts, AttemptEvidencePanel.tsx
│  ├─ services/
│  │  ├─ api.ts                   Tauri invoke / webStore 双适配
│  │  ├─ csv.ts / divingfishReport.ts
│  │  └─ webStore.ts              浏览器预览 localStorage
│  └─ pages/
│     ├─ CorePages.tsx            挂载总览/曲库/成绩/B50（含新 features 组件）
│     └─ WorkPages.tsx            挂载分析/计划/导入/成绩卡/设置（含新 features 组件）
├─ src-tauri/
│  ├─ Cargo.toml / Cargo.lock / tauri.conf.json
│  ├─ capabilities/default.json
│  ├─ resources/                  WebView2Loader.dll, THIRD_PARTY_NOTICES.txt
│  ├─ migrations/                 0001_init.sql, 0002_reliable_sync_and_groups.sql, 0003_v020_product.sql
│  ├─ tests/fixtures/lxns-alias-live.json  官方真实别名测试 fixture（1,105 曲/3,151 别名）
│  └─ src/
│     ├─ main.rs / lib.rs         Tauri 启动、全部 command 注册（generate_handler!）
│     ├─ commands.rs              业务 IPC 命令（含 record_attempt、import_aliases_data、create_profile、sync_lxns_scores 等）
│     ├─ divingfish.rs            水鱼 OAuth PKCE、令牌文件与刷新互斥锁、5 个 divingfish_* command
│     ├─ db.rs                    SQLite、演示种子、导入事务、别名映射与快照写入、查询聚合
│     ├─ domain/rating.rs         Rust 评分/B50/模拟（注意 simulate_target 尚未暴露为 IPC command）
│     ├─ import_export/           parse.rs 等 CSV/JSON 解析与备份恢复
│     ├─ providers/mod.rs         LXNS HTTP 客户端、系统代理读取（reg.exe）与多通道回退
│     └─ auth/mod.rs              Token 仅内存策略说明
├─ scripts/
│  ├─ build-windows-packages.ps1  参数化一键构建 user/machine/portable 与 SHA256SUMS（推荐）
│  ├─ machine-nsis-config.json    perMachine NSIS 覆盖配置
│  ├─ generate_icons.py
│  └─ verify_core.sh              无 GTK 环境下核心逻辑验证脚本
└─ docs/
   ├─ PRODUCT.md / ARCHITECTURE.md / DATA_SOURCES.md / RATING_RULES.md / PRIVACY.md / UI_GUIDE.md
   ├─ QA_REPORT.md                v0.2.0 QA 报告（与交付包根目录 QA_REPORT.md 一致）
   ├─ WINDOWS_DISTRIBUTION.md     分发说明（已更新为最终交付 SHA256）
   ├─ HANDOFF.md                  本文档
   └─ screenshots/                顶层 *.png 为 0.1.2 旧截图存档；v0.2.0/ 子目录为最终交付 6 张新截图
```

## 3. 本地运行与打包

### 浏览器 UI 预览（仅 UI 调试用）

```powershell
npm ci
npm run dev
```

### Tauri 桌面开发

```powershell
npm ci
npm run tauri dev
```

### Windows 打包（推荐脚本）

```powershell
# 自动处理 user NSIS、machine NSIS 覆盖配置、便携 5 文件 zip 和 SHA256SUMS.txt
# 若用 windows-gnu 工具链且设置了 MinGW 环境变量，脚本会自动注入对应链接参数
powershell -ExecutionPolicy Bypass -File scripts/build-windows-packages.ps1 -OutDir C:\build-output
```

单包手动命令（在 `repo/` 下）：

```powershell
npx tauri build                                                        # 当前用户版 + release\maimai-lab.exe
npx tauri build --config scripts/machine-nsis-config.json              # 整机版（立刻复制改名防覆盖！）
npx tauri build --no-bundle                                            # 仅 release\maimai-lab.exe（无 NSIS）
```

NSIS 产物默认位于 `src-tauri\target\release\bundle\nsis\MaimaiLab_0.2.0-preview_x64-setup.exe`（若设置了环境变量 `CARGO_TARGET_DIR` 则在 `$env:CARGO_TARGET_DIR\release\bundle\nsis\` 下）。

## 4. 已核对的最终交付哈希（SHA-256）

| 文件 | SHA-256 |
|---|---|
| `MaimaiLab-v0.2.0-preview-windows-x64-user-setup.exe` | `7f0dd51cc1a0d5d145a007089d755798b09bb238bffef543587f3581acddf649` |
| `MaimaiLab-v0.2.0-preview-windows-x64-machine-setup.exe` | `ec33f8da1b4fc0e3cd787e292fe3fd231e2b1a531fc8b45e29343743e1b3ca12` |
| `MaimaiLab-v0.2.0-preview-windows-x64-portable.zip` | `7f136ca32e5c624f0b641d266e5968602a459740095c3c503aeb7a0c50be9502` |
| `MaimaiLab-v0.2.0-preview-source.zip` | `f4c17693f639a1b2d7ae6bd76745c9dd6ab65f162d28979cc6bf48ac1eb6dc69` |

## 5. 测试入口

```powershell
npm run typecheck        # tsc --noEmit（v0.2.0 实测 0 错）
npm test                 # vitest run（v0.2.0 实测 65/65 通过，8 个测试文件）
npm run build            # tsc --noEmit && vite build
cd src-tauri; cargo test --lib   # v0.2.0 实测 21/21 通过
```

真实 WebView2 窗口 CDP 端到端脚本与说明在交接包 `tools/e2e/`（不放在 GitHub 源码仓中也可，本机已有完整副本）。

## 6. 下一阶段真实的待办与改进建议（已剔除已完成项）

> 以下已核实代码与注册表：`rating_snapshots` 写入与总 Rating 曲线、`aliases` 别名表与幂等导入、`sync_lxns_scores` 命令及 UI 入口、水鱼 OAuth/PKCE **均已完成**，不要再当新功能重复造轮子。

1. **代码签名与公开发布加固**：申请 OV/EV 证书签名主程序与 NSIS，配置 Tauri updater 签名与自动更新；发布前把新构建哈希写回本文档与 `WINDOWS_DISTRIBUTION.md`。
2. **统一模拟计算路径**：Rust 领域层已有 `simulate_target`，但未在 `lib.rs` 的 `generate_handler!` 暴露 command；前端模拟器目前调用 `src/features/b50/multiSimEngine.ts`（TS 实现）。如要前后端计算强一致，可新增 `simulate_target` command 并做 TS/Rust 结果对拍测试。
3. **LXNS 个人 Token 同步实机联调与凭据安全**：`sync_lxns_scores`（内存 Token）代码和 `WorkPages.tsx` 入口已存在，但 v0.2.0 未用真实个人 Token 复测（本机代理对 `maimai.lxns.net` 出口 TLS 断流）。后续如需持久化，须显式用户授权并使用 Windows Credential Manager/DPAPI，不能明文写 SQLite 或 JSON。401/403/429 分支补专项测试。
4. **数据库与事务小项收口**：
   - `create_profile` 目前在互斥锁内逐条插入（单条原子、整体未包显式事务），建议包进显式事务，异常时整体回滚；
   - 推荐页「锁定/隐藏」偏好目前存 localStorage（键 `maimailab_rec_prefs_v1`）不按档案隔离、不含于 JSON 备份，可迁到后端按档案持久化；
   - 为 1 万/5 万/10 万条成绩记录测导入事务与查询性能，按需加索引和分页/虚拟滚动。
5. **OCR（尚未实现）**：若做截图自动识别，需保留原图引用、识别置信度、人工确认流程与证据关联，不得把 OCR 结果未经确认直接当正式成绩入库；当前产品明确为「对照截图手填」。
6. **多环境 CI 验证**：本仓库 `.github/workflows/ci.yml` 可在 GitHub Actions 的 `windows-latest`（MSVC）上跑前端测试与 Tauri 构建矩阵，用于验证非 GNU 环境的通用可编译性。

## 7. 关键设计约束与隐私

- 达成率 `achievement_bp` 整数（`100.5000% = 1_005_000`），定数 `constant_x10`（`14.7 = 147`）。
- B35/B15 分组未知不进正式总分；SD/DX 是谱面类型不是新旧组依据；同 chart B50 只取最佳但原始观察不物理删。
- `judgments.note_type` 只允许小写 `'total','tap','hold','slide','touch','break'`；未填项写 SQL NULL；FAST/LATE 不计入基础判定合计；BREAK CP 命中率分母证据不足不展示。
- ID 形态：`profiles.id` 形如 `profile_<uuid>`，`songs.id` 形如 `song_lxns_<uuid>`（外部 ID 查 `song_external_ids`，水鱼 DX ID 偏移 +10000；宴谱面 ID 100018–161852）。官方别名接口结构为顶层 `{aliases:[{song_id:number, aliases:string[]}]}`，别名入库用 `provider='lxns'` 的外部 ID 反查。
- 数据库默认路径：`%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db`；可用环境变量 `MAIMAILAB_DB_PATH` 覆盖（E2E 和冒烟均依赖这一点做隔离）。
- 不使用官方 Logo、曲绘、音频或游戏资源；图标为原创几何图形。详见 `docs/PRIVACY.md`。
