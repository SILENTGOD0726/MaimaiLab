# QA 报告 · v0.2.0-preview

测试日期：2026-12-28（Asia/Shanghai）  
平台：Windows 11 x64 实机（MSI GP76，WebView2 Runtime 159.0.4402.78）  
构建配置：Tauri 2 + Rust release + Vite production（`tauri build`，正式包无调试端口）

## 1. 静态与单元/集成测试

| 项目 | 结果 | 说明 |
|---|---|---|
| TypeScript 严格检查 | 通过（0 错误） | `npx tsc --noEmit`（开启 `strict` / `noUnusedLocals` / `noUnusedParameters`） |
| 前端 Vitest | **65 / 65 通过**（8 个测试文件） | 覆盖别名搜索（外号/全半角/多词 AND）、三模式推分、多目标 B50 模拟、成绩卡 50 格与单曲渲染、逐判定校验、API/Web 回退等 |
| Rust `cargo test --lib --offline` | **21 / 21 通过** | 覆盖 OAuth PKCE S256/回环/刷新轮换锁、迁移与档案指针、多档案隔离、官方 LXNS 别名 fixture（1,105 首/3,151 别名）映射与幂等、逐判定 NULL 保留与回滚等 |
| 正式前端生产构建 | 通过 | `vite build` 54 模块，`dist` JS 约 306.31 kB（gzip 约 102.27 kB） |

## 2. 真实 Tauri GUI 端到端测试（隔离 SQLite + 隔离 WebView2 Profile）

运行方式：编译专用测试二进制（仅在 `additionalBrowserArgs` 加入 `--remote-debugging-port=19571`），用 Playwright-core 通过 CDP 驱动真实 `maimai-lab.exe` 窗口，全流程 **53 秒内完成并全部断言通过**（`pageErrors` 为 0）。正式交付包随后用干净默认配置重新编译，并在冒烟中确认端口 19571 未开放。

| 步骤 | 实测结果 |
|---|---|
| 演示数据初始化与总览 | 成功；总 Rating 曲线组件渲染真实快照点（未伪造历史点，明确提示当前真实快照点数），总览精选 10 首卡片正常 |
| 真实公共曲库导入 | 本地导入官方 LXNS `song/list?notes=true` JSON：落库 **5,671 条谱面** |
| 真实官方别名导入 | 本地导入官方 `alias/list` JSON：首次插入 **3,110 条**，跳过未匹配本地曲库的 **41 条**；第二次重复导入插入 0、`duplicates=3,110`（幂等验证通过） |
| 外号与全半角搜索 | 搜索外号 `真爱歌` 命中 `True Love Song` 4 张难度谱面，表格内联展示别名标签；全角输入搜索命中正常 |
| B50 页完整同屏 | 默认同屏显示完整 B35（35/35）与 B15（15/15），实测 `.chart-card` 数量 = **50**（不再只画 8 首） |
| 多目标 B50 模拟 | 一键「填入末位提分示例」加入 4 个末位提分目标（默认 +0.75%），模拟总 Rating 12,595 → 12,616（净增 +21），支持搜索（别名/全半角/多词）、目标达成率 4 位小数与 FC 目标 |
| 成绩卡工坊 | B50 横版 canvas 实测 **1920×1080**（35+15 等宽全网格导出落盘核验）；单曲金色竖版 canvas 实测 **1080×1350**，`toDataURL` 长度 **269,346** 字节 |
| 多档案隔离与切换 | 新建空档案后 B50 为空、共享公共曲库 5,671 谱面仍在；切回演示档案恢复 50 首最佳成绩 |
| 截图对照与逐判定录入 | 加载合成示意结算图（非真实游戏成绩），填 TAP CP=490 / P=310 / G=35 / GR=6 / M=4（FAST/LATE 留空）及 HOLD P=80，保存 toast `本次成绩与判定已保存` 命中；`attempt_judgment_summary` 返回 CP=490、P=310、FAST/LATE = `null`（未误算为 0） |
| SQLite 只读交叉核验 | `play_attempts` 行数 = **1**，`judgments` 行数 = **2**，`rating_snapshots` 行数 = **2**，`tap` 的 `fast` 列 SQL `NULL` 行数 = **1**；成绩记录不含本地全路径（`notes_contains_full_windows_path=false`） |
| 练习分析页真实汇总 | 「判定证据状态」卡实时显示 5 类判定汇总与 TAP CP 490 |
| LXNS 在线刷新回退（如实记录） | 点击「在线刷新公共曲库」后 **20.6s** 内稳定结束并弹出完整中文指引（无静默挂起、无无限转圈）：系统代理通道与直连通道均失败，WebView2 fetch 回退亦失败，提示为 TUN/fake-IP 或节点出口问题并给出 DIRECT 规则/切换节点/浏览器另存 JSON 本地导入三条路径 |
| 设置页版本号 | 显示 `0.2.0-preview` |

### LXNS 在线拉取本机失败的外部原因说明（不伪报成功）

本机 Clash Verge（mihomo，`127.0.0.1:7897`）开启 fake-IP/TUN，对 `maimai.lxns.net` 多次测试在 TLS ClientHello 后约 5s 断流（未到 HTTP 层，curl/Invoke-WebRequest/WebView2 均复现），而 `diving-fish.com` 正常。这是当前代理节点出口问题，非客户端逻辑可绕过。软件已做多通道回退（Rust 侧读取 Windows 系统代理 `ProxyEnable/ProxyServer` 后优先系统代理再直连双通道，connect_timeout 8s、总超时 22s；前端受 `allowRemoteCatalog` 开关约束再做 WebView2 fetch 回退；最终本地官方 JSON 导入兜底）。

## 3. 三包构建与安装/运行/卸载冒烟（正式干净配置包）

| 包类型 | 安装退出码 | 运行 13s 后窗口与响应 | 调试端口 19571 | 随包许可声明 | 卸载结果 |
|---|---|---|---|---|---|
| user NSIS（当前用户） | 0 | 首次安装冷启动 13s 时标题尚在初始化；**复测全新安装 25s 窗口标题 `MaimaiLab · 舞萌 DX 个人成绩实验室`、Responding=True** | 未开放 | `THIRD_PARTY_NOTICES.txt` 235,909 B 存在 | `/S` 退出码 0，主程序与 notices 均删除 |
| machine NSIS（全机器） | 0 | 13s 标题完整、Responding=True、未退出 | 未开放 | 存在（235,909 B） | `/S` 后主程序与 notices 均删除 |
| 便携 zip（5 文件） | 解压即用 | 13s 标题完整、Responding=True、未退出 | 未开放 | 存在，zip 严格包含 5 个条目：`MaimaiLab.exe`、`WebView2Loader.dll`、`THIRD_PARTY_NOTICES.txt`、`LICENSE`、`使用说明.txt` | 测试目录已清理（测试时产生的 db/wal/shm 为环境变量指定临时库文件，非 zip 内容） |

## 4. 代码签名与已知边界（诚实声明）

- 3 个 Windows 可执行产物 `Get-AuthenticodeSignature` 状态均为 **`NotSigned`**（无商业代码签名证书）。首次运行可能触发 SmartScreen「未知发布者」，请核对 `SHA256SUMS.txt` 后放行。
- OCR 未启用：逐判定录入为对照本机截图手动填写；物量合计不一致给出黄色提醒但不阻止保存。
- 推荐页的「锁定/隐藏」偏好存于 `localStorage`（键 `maimailab_rec_prefs_v1`），不按档案隔离、不含于 JSON 备份。
- `create_profile` 在数据库互斥锁内逐条执行插入（每条语句原子），未包显式事务；`app_settings` 默认值完整（`allow_remote_catalog DEFAULT 1`）。
- 水鱼 OAuth 只读同步沿用 0.1.3 已在真实账号验证的实现（PKCE S256 + `127.0.0.1` 随机端口回环 + refresh token 独立文件 `divingfish-oauth.json` 与互斥锁轮换 + 断开先删本地再服务端撤销）；0.2.0 未重新读取或触碰用户真实水鱼令牌，E2E 全部使用合成演示档案。
- RTSS/MSI Afterburner 全局钩子可能导致部分机器 WebView2 白屏：使用说明已提示加入 RTSS 排除或临时退出小飞机。

## 5. 交付包哈希（SHA-256）

以下 3 个二进制包哈希如下；`source.zip` 在本文档定稿后打包，其 SHA-256 与下表共同收录于同目录 `SHA256SUMS.txt`：

| 文件 | 字节数 | SHA-256 |
|---|---|---|
| `MaimaiLab-v0.2.0-preview-windows-x64-machine-setup.exe` | 4,767,735 | `ec33f8da1b4fc0e3cd787e292fe3fd231e2b1a531fc8b45e29343743e1b3ca12` |
| `MaimaiLab-v0.2.0-preview-windows-x64-portable.zip` | 3,406,754 | `7f136ca32e5c624f0b641d266e5968602a459740095c3c503aeb7a0c50be9502` |
| `MaimaiLab-v0.2.0-preview-windows-x64-user-setup.exe` | 4,767,227 | `7f0dd51cc1a0d5d145a007089d755798b09bb238bffef543587f3581acddf649` |

## 6. 截图清单（合成演示数据 + 公开曲库别名，不含真实账号隐私）

- `screenshots/01-overview.png`：总览（Rating 概览、真实总 Rating 快照曲线与推分建议）
- `screenshots/02-library-aliases.png`：曲库搜外号「真爱歌」命中 4 张谱面与内联别名标签
- `screenshots/03-b50-multisim.png`：多目标 B50 模拟器 4 目标与 B35/B15 净增明细
- `screenshots/04-card-b50-50items.png`：成绩卡工坊 B50 横版等宽 50 格布局
- `screenshots/05-card-single.png`：成绩卡工坊单曲 1080×1350 金色成就主题
- `screenshots/06-attempt-evidence.png`：截图对照逐判定录入与未填 NULL、物量提醒
