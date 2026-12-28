# MaimaiLab · 舞萌 DX 个人成绩实验室

> 离线优先、SQLite 本地数据库驱动的舞萌 DX 个人成绩分析工作台。  
> **非官方第三方项目**，与 SEGA、舞萌 DX 官方团队、LXNS 或水鱼查分器服务无隶属、授权或合作关系；不使用官方 Logo、曲绘、音频或游戏资源。

当前版本：**0.1.4-preview**（2026-12-28，Windows x64）。面向所有 Windows 用户提供可直接安装/解压使用的个人成绩工具，同时提供完整可复现源码。

## 核心能力

- Tauri 2 + Rust（`rusqlite` bundled、`reqwest` rustls）+ React 18 + TypeScript + Vite 桌面应用；SQLite `schema_migrations` 版本化迁移（v1→v2 迁移前自动 `VACUUM INTO` 备份），二次启动稳定。
- 本地档案与隔离的合成演示模式；CSV/JSON 导入（BOM、字段别名、逐行错误报告、内容哈希幂等去重、未知谱面隔离、手动录入）。
- 曲库筛选、成绩表、B35/B15 分组、B50 Rating 模拟器（AP/AP+ 规则明确）、练习分析、训练计划、JSON 严格备份/还原与 CSV 导出。
- 离线 Canvas 成绩卡工坊（1080×1350 PNG，支持匿名导出）。
- **LXNS 落雪咖啡屋**：公共曲库在线刷新或本地 JSON 导入（支持 `MAIMAILAB_DB_PATH` 隔离环境导入）；个人成绩使用 `X-User-Token` 只读同步，Token 仅驻留单次请求内存、不落盘。
- **水鱼查分器 OAuth 只读同步（v0.1.2 接入，v0.1.3 对齐加固并经真号全链路复测，v0.1.4 进一步收敛优先级与导入原子性）**：
  - 官方 OAuth 公开客户端（`client_id` 公开标识，无 `client_secret`），强制 PKCE S256 与 `state` 防 CSRF，回环回调固定 `http://127.0.0.1:<随机端口>/callback`（协议与路径严格比对，仅端口放宽），优先调起 Edge 复用已登录会话。
  - 只申请最小只读权限 `openid prober.records.read`；**不索取水鱼密码、Cookie、JWT 或 Import-Token**，不具备上传/修改水鱼成绩权限。
  - 访问令牌 15 分钟（900 秒）有效，过期前自动在互斥锁内刷新并**先原子落盘轮换后的新 refresh_token 再使用**（官方强制轮换机制，旧 refresh token 复用会被视为泄露吊销整链）。
  - 令牌只保存在数据库同目录的独立文件 `divingfish-oauth.json`，**绝不写入 SQLite 数据库、备份 JSON、导出文件或传给前端**。
  - 支持「一键同步已授权成绩」「断开并撤销授权」：v0.1.3 起断开操作进入 `busy` 互斥并持有 `token_lock`，**先删除本地 `divingfish-oauth.json` 令牌文件再尽力向服务端 revoke**（断网/超时也保证本机令牌立即清除），已同步的本地成绩保留不删。
  - 宴会场（UTAGE）自动识别并排除出 B50（兼容 `type="DX"`、`level` 带 `?`、纯宴会 LXNS 条目以及水鱼宴会 `song_id >= 100000` 区段特征）；水鱼 DX `song_id` 采用 `LXNS 基础 ID + 10000` 偏移，v0.1.3 已做自动对齐与同名交叉校验，曲库暂未收录的普通曲目记为未匹配（`chart_id=NULL`），补曲库后自动回填。

## 普通用户下载与安装（Windows x64）

交付目录：`MaimaiLab-v0.1.4-preview/`（含 `SHA256SUMS.txt` 与 `交付说明.md`）。

| 产物文件 | 安装范围 / 方式 | SHA256 |
| --- | --- | --- |
| `MaimaiLab-v0.1.4-preview-windows-x64-user-setup.exe`（4,648,870 B） | 当前用户安装，通常无需管理员权限（**个人首选**） | `de19614570eddd9b892a6a956135ec3c8dd08388eb96009551374b026d7d6fa7` |
| `MaimaiLab-v0.1.4-preview-windows-x64-machine-setup.exe`（4,648,247 B） | 整机所有用户安装（`perMachine`），需要管理员权限 | `9038b86268de2052169822e798fdf586e848de7459b13ff6dc350769c03dbd8a` |
| `MaimaiLab-v0.1.4-preview-windows-x64-portable.zip`（3,279,276 B） | 免安装便携包，解压后运行 `MaimaiLab.exe`（数据仍默认写 `%LOCALAPPDATA%`） | `ed6403d67f23abd5a1ce8f950ebf51fa4c9ebd7960fde32ad32e74b378eccfc1` |

- 安装后目录包含主程序 **`maimai-lab.exe`**、`WebView2Loader.dll`、**`THIRD_PARTY_NOTICES.txt`**（第三方开源许可声明）和 `uninstall.exe`；便携包含 `MaimaiLab.exe`、`WebView2Loader.dll`、`THIRD_PARTY_NOTICES.txt`、`LICENSE`、`使用说明.txt`（共 5 个文件）（本构建使用 GNU 工具链动态链接 WebView2Loader，已随包资源映射保证同目录存在，杜绝 `0xC0000135` 启动失败）。
- **版本取代关系**：`v0.1.4-preview` 取代 `v0.1.3-preview` 与 `v0.1.2-preview`（0.1.3、0.1.2 目录均保留未动仅供历史对照）；`v0.1.0-preview` 与 `v0.1.1-preview` 继续废止。0.1.4 修复了 0.1.3 设置页「版本与来源」误显 `0.1.2-preview` 的漏改，并修复了手动占位谱面在保留练习目标后重导可能撞 `chart_mappings` 唯一键并产生孤儿行的边界缺陷。
- 源码包 `MaimaiLab-v0.1.4-preview-source.zip` 的哈希记录在交付目录 `SHA256SUMS.txt` 与 `交付说明.md`（避免包内文档引用自身压缩包哈希的循环依赖）。
- **所有安装包与 EXE 均未购买商业代码签名证书（`NotSigned`）**：首次运行 Windows SmartScreen 可能提示“未知发布者”。请先核对 `SHA256SUMS.txt` 哈希一致，再自行判断是否运行；本发布不使用自签名证书冒充受信任签名。
- **微星小飞机 / RTSS 用户注意**：部分装有 MSI Afterburner 或 RivaTuner Statistics Server（RTSS）的电脑，其全局钩子 `RTSSHooks64.dll` 注入 WebView2 会导致界面进程崩溃（异常码 `0xc000041d`）。若遇到启动闪退，请暂时退出 Afterburner/RTSS，或在 RTSS 中将本程序加入 Hook 排除列表（详见分发说明与便携包内 `使用说明.txt`）。
- 数据库默认位置：`%LOCALAPPDATA%\net.maimailab.desktop\maimailab\maimailab.db`；水鱼令牌位于同目录 `divingfish-oauth.json`。卸载不自动删除个人数据目录。

## 开发者快速运行与构建

Windows 10/11 x64 需 Node.js 20+、Rust stable（推荐 MSVC 工具链 + Visual Studio C++ Build Tools；本项目构建机使用 GNU 工具链亦可复现）与 WebView2 Runtime。

```powershell
npm ci
npm run dev          # 浏览器预览（localStorage，非正式桌面数据路径）
npm run tauri dev    # 桌面开发

# 正式打包：当前用户版
npx tauri build --bundles nsis
# 正式打包：整机所有用户版
npx tauri build --bundles nsis --config "{\"bundle\":{\"windows\":{\"nsis\":{\"installMode\":\"perMachine\"}}}}"
```

NSIS 原始输出：`src-tauri/target/release/bundle/nsis/MaimaiLab_0.1.3-preview_x64-setup.exe`。

## 测试与质量命令

```bash
npm run typecheck    # tsc --noEmit
npm test -- --run    # Vitest（13 项）
./scripts/verify_core.sh   # Linux 无 GTK 核心验证（6 项评分/解析单测 + 12 项 SQLite 集成测试）
cd src-tauri && cargo test --lib   # 有桌面依赖环境跑 Rust 库单测（Windows GNU 下验证 11 项通过）
```

水鱼 OAuth 相关代码位于 `src-tauri/src/divingfish.rs`（PKCE、回环监听、刷新/撤销、5 个 Tauri 命令）与 `db.rs` 的 `sync_divingfish_scores`（`song_id` 反查 LXNS、宴会场排除、幂等与回填）；前端卡片在 `src/pages/WorkPages.tsx` 导入管理页，格式化测试在 `src/services/divingfishReport.ts`。

## 界面实拍（正式 release 实机运行，演示档案数据；界面布局与 0.1.3 一致，左下角版本标签及导入页新增提示文案沿用 0.1.2 实拍截图）

| 总览（Rating 与水鱼报告总分一致） | B50 模拟器 |
| --- | --- |
| ![总览](docs/screenshots/overview.png) | ![B50](docs/screenshots/b50-simulator.png) |

| 导入管理（含水鱼 OAuth 卡片） | 成绩卡工坊 |
| --- | --- |
| ![导入](docs/screenshots/import.png) | ![成绩卡](docs/screenshots/card-workshop.png) |

| 960×640 窄窗口响应式 B50 页 |
| --- |
| ![窄窗口](docs/screenshots/b50-960x640.png) |

## 数据来源与隐私

- LXNS API 文档：<https://maimai.lxns.net/docs/api/maimai>
- 水鱼 OAuth 文档：<https://maimai.diving-fish.com/manual/docs/developer/oauth-api-document/>
- 水鱼查分器 API 文档：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- OAuth 迁移说明：<https://maimai.diving-fish.com/manual/docs/developer/oauth-migration/>
- 无遥测、无后台自动轮询；联网仅发生在用户主动点击曲库刷新、LXNS 个人同步、水鱼 OAuth 授权/同步/撤销时。CSP 仅放行自身与 Tauri IPC 及 `https://maimai.lxns.net`（外部水鱼请求由 Rust 后端发出，不经前端 fetch）。

详见 `docs/DATA_SOURCES.md`、`docs/PRIVACY.md`、`docs/QA_REPORT.md` 与 `docs/WINDOWS_DISTRIBUTION.md`。

## 已知边界（诚实说明）

1. **LXNS 个人在线同步未做真实账号活测**：因未获用户 LXNS 个人 Token，个人同步仅用官方 schema fixture 与 SQL 故障注入验证；公共曲库 JSON 与本地导入已实测。
2. 水鱼 `divingfish-oauth.json` 为**本地明文 JSON 文件**，依赖 Windows 用户目录 ACL 保护，当前未做 DPAPI/Credential Manager 加密；请妥善保管个人系统账户，勿把整个应用数据目录发给别人。Access Token 为无状态令牌，撤销后最长约 15 分钟自然失效（Refresh Token 撤销已实测立即生效）。
3. 水鱼读取受官方配额（控制台显示每用户每日额度有限）、用户“成绩掩码”和“查分器用户协议”同意状态限制；接口返回不含曲名和游玩时间，曲名依赖本地 LXNS 映射反查，`played_at` 为空。程序不读取水鱼 B50 hint，而是按本地 B35/B15 规则重算（真实账号实测本地重算 16171 与水鱼报告总分 16171 一致）。
4. 无商业 OV/EV 代码签名，SmartScreen 信誉未建立；未做自动更新，后续升级需手动下载校验。
5. 多 profile 底层分组已隔离，但当前主 UI 是单当前档案流程，无多账号快速切换器；`rating_snapshots` 历史总 Rating 表未自动写入，总览折线明确标注为近期单曲 Rating 观测。

## 许可

自有代码与原创几何图标以 MIT 许可发布（`LICENSE`）。第三方服务名称、接口格式与权利归各自权利人所有（`NOTICE`）。
