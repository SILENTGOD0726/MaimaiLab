# MaimaiLab · 舞萌 DX 个人成绩实验室

> 离线优先、本地 SQLite 驱动的舞萌 DX 个人成绩分析工作台。  
> **非官方社区项目**，与 SEGA、舞萌 DX 官方团队及各查分器运营方无隶属、授权或合作关系；不使用官方 Logo、曲绘、音频或游戏资源。

当前版本：**0.2.0-preview**。

## 核心能力

- **多档案隔离**：支持新建/切换多个本地档案，当前档案指针持久化；成绩、B50 分组覆盖、训练计划相互隔离（公共曲库与别名在库内共享）。明确隔离的合成演示档案可随时清除。
- **真 50 首成绩与总 Rating 曲线**：B35 与 B15 默认同屏完整展示；导入、曲库同步、LXNS 同步、水鱼同步、备份恢复与手动逐判定录入产生真实成绩变化时自动写入 `rating_snapshots` 与 `b50_items`，绘制真实总 Rating 成长曲线（空数据/空库不伪造历史点）。
- **曲库与官方别名**：接入 LXNS 公共曲库与官方别名表（`aliases: [{song_id, aliases}]`），支持在线刷新（原生 HTTP 系统代理→直连回退，失败后前端 WebView2 fetch 二次回退；尊重设置中的“允许联网刷新公共曲库”开关）及本地 JSON 导入兜底；别名按 `song_id` 映射到本地曲目，未入库曲目跳过计数并幂等去重。
- **多维曲库搜索**：曲名/别名/艺术家统一索引、全半角互通（含 `U+3000`）、空格多词 AND、定数区间、BPM 区间、已打/未打、谱师筛选与分页；支持分组覆盖与一键加入目标。
- **三模式推分与多目标模拟**：稳妥 / 挑战 / AP 三模式推荐，支持锁定/隐藏与 4 首、8 首一键训练清单；多目标模拟器支持同时模拟多首目标达成率与 FC 状态对 B35/B15 进出榜和总 Rating 净增的影响，不写入真实成绩。
- **训练计划闭环**：训练计划排序单事务保存；练习记录与最佳成绩分离。
- **截图对照与逐判定录入（手填，非 OCR）**：本地预览本机结算截图（缩放/旋转/平移），手填 TAP/HOLD/SLIDE/TOUCH/BREAK × CP/Perfect/Great/Good/Miss/Fast/Late；未填字段写 SQL `NULL` 并在界面与练习分析中显示 `—`（绝不补 0）。仅记录截图文件名、不上传图片、不存本机完整路径；只有高于当前最佳达成率的新记录才更新最佳成绩观察。练习分析页展示真实判定聚合统计。
- **成绩卡工坊**：完整 B50（B35+B15 共 50 格）与单曲成就卡，支持竖版（1080×1350）、Story（1080×1920）、横版（1920×1080）三种尺寸和极简深色 / 金色成就两套主题，纯本地 Canvas 渲染导出 PNG。
- **数据导入与同步**：
  - CSV / JSON 导入（UTF-8 BOM、字段别名、逐行错误、重复哈希、占位谱面后续自动重绑定官方曲库）、手动录入、JSON 备份/恢复（排除 OAuth 令牌）与 CSV 导出。
  - **水鱼查分器官方 OAuth 只读同步**：PKCE S256 + `127.0.0.1` 动态回环回调 + `state` CSRF 校验，scope 仅 `openid prober.records.read`（可选 `prober.rating`），不获取密码、Cookie 或 Import-Token；refresh token 保存在应用数据目录 `divingfish-oauth.json`（依赖 Windows 账户 ACL 保护，不进数据库/备份/日志），支持 token rotation 互斥锁、取消授权安全清理与断开时先删本地再调服务端撤销。
  - **LXNS**：公共曲库只读接口 + 个人只读 Token 拉取（Token 仅本次请求内存使用、不持久化），水鱼 Import-Token 也可在导入页手动配置使用。

## 快速运行

### 前端开发 / 浏览器预览

```bash
npm ci
npm run dev
```

打开 `http://127.0.0.1:1420`。浏览器预览使用 localStorage 回退，仅用于前端 UI 验证；正式桌面数据路径为 Tauri + SQLite。

### Tauri 桌面构建

Windows 10/11 x64 需 Node.js 20+、Rust stable、MinGW/MSVC 工具链（按本机配置）与 WebView2 Runtime：

```powershell
npm ci
npm run tauri build
```

产物位于 `src-tauri/target/release/bundle/nsis/MaimaiLab_0.2.0-preview_x64-setup.exe`（未使用 `CARGO_TARGET_DIR` 重定向时）。

v0.2.0-preview 提供 4 种 Windows 交付包，SHA256 以随包 `SHA256SUMS.txt` 与 `交付说明.md` 为准：

| 产物 | 适用场景 |
| --- | --- |
| `MaimaiLab-v0.2.0-preview-windows-x64-user-setup.exe` | 当前用户安装（推荐个人电脑） |
| `MaimaiLab-v0.2.0-preview-windows-x64-machine-setup.exe` | 整机所有 Windows 账户安装（需管理员权限） |
| `MaimaiLab-v0.2.0-preview-windows-x64-portable.zip` | 免安装解压运行（含 LICENSE、THIRD_PARTY_NOTICES.txt、使用说明.txt） |
| `MaimaiLab-v0.2.0-preview-source.zip` | 完整可构建源码（含真实 LXNS 别名测试 fixture） |

## 测试与质量命令

```bash
npm run typecheck       # tsc --noEmit（strict + noUnusedLocals）
npm test                # Vitest（前端与领域单测）
cargo test --lib        # 在 src-tauri 下执行 Rust 核心/数据库/水鱼测试（Windows GNU 工具链建议 --lib）
```

当前实测计数与端到端验收记录见交付包中的 `QA_REPORT.md` 与 [`docs/QA_REPORT.md`](docs/QA_REPORT.md)。交接说明见 [`docs/HANDOFF.md`](docs/HANDOFF.md)。

## 数据来源与隐私

- LXNS 落雪咖啡屋：<https://maimai.lxns.net/docs/api/maimai>
- Diving-Fish 水鱼：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- 个人数据仅保存在本机应用数据目录 `%LOCALAPPDATA%\net.maimailab.desktop\maimailab\`（可用环境变量 `MAIMAILAB_DB_PATH` 隔离指定），默认无遥测。
- 不抓取机台、不拦截微信/查分器凭据、不绕过公开性或登录限制。
- 第三方开源许可声明随包附带 `THIRD_PARTY_NOTICES.txt`。

## 已知边界（诚实声明）

1. **OCR 未启用**：逐判定数据依赖人工对照截图录入，软件不做自动图片识别，也不从 DX 分反推判定桶。
2. **国服新旧曲分界与版本规则**：B35/B15 分界按当前版本规则与已知版本号计算；无法确认版本的曲目不会仅凭 SD/DX 类型猜测分组，可在曲库手动覆盖。`ratings` 规则基线仍需按当季官方公告复核。
3. **代码签名**：所有 Windows 可执行文件未做商业代码签名（Authenticode `NotSigned`），SmartScreen 可能提示“未知发布者”；请用 `SHA256SUMS.txt` 核对完整性后自行决定是否运行。
4. **LXNS 在线可用性依赖网络出口**：若本机代理（如 Clash/Mihomo）节点对 `maimai.lxns.net` 在 TLS 握手阶段断流，原生与内置浏览器两条在线通道都会失败；软件会给出明确错误与操作建议，并提供本地曲库/别名 JSON 导入兜底（不修改用户代理配置）。
5. **推分偏好存储位置**：推荐页的“锁定/隐藏”偏好保存在 WebView `localStorage`（`maimailab_rec_prefs_v1`），按设备而非按档案隔离，且不写入 JSON 备份。
6. 演示档案曲名与成绩为合成数据，用于体验界面与算法，不代表真实玩家记录。

## 许可

自有代码与原创几何图标以 MIT 许可发布，见 [`LICENSE`](LICENSE) 与 [`NOTICE`](NOTICE)。
