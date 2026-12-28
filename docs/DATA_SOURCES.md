# 数据来源与接口核对

核对与实测日期：**2026-12-28（UTC+8）**。LXNS 核对未使用个人 Token；水鱼核对使用程序所有者本人 Edge 登录态完成真实 OAuth 授权测试（昵称、QQ、Import-Token 等隐私值不写入任何文档与日志产物）。

## 1. LXNS 落雪咖啡屋

- API 文档：<https://maimai.lxns.net/docs/api/maimai>
- OAuth 指南（本程序对 LXNS 未实现 OAuth，采用个人 API Key）：<https://maimai.lxns.net/docs/oauth-guide>
- Base URL：`https://maimai.lxns.net/api/v0`

### 公共曲库与本地字段映射（v0.1.1 已修正）

- 公共接口 `GET /maimai/song/list?notes=true` 返回 `songs`、`genres`、`versions`；实测版本包含 `25000`（2025）、`25500`（2026，含增量 `25501…25506` 版本族）、`26000`（2027，配信日 `2026-12-16`）。公开响应数量随版本更新变化。
- 本机 Windows 直连 `maimai.lxns.net` 在 Node/curl 下曾出现 TLS 握手失败（本机网络/TLS 环境因素），因此联调测试使用已下载的真实公共曲库 JSON 文件本地导入（1,376 首曲目，成功生成 5,621 张普通 DX/SD 谱面）；界面同时保留「在线刷新公共曲库」按钮。
- `song.id` → `song_external_ids(provider='lxns', external_id=...)`（字符串存防精度丢失），`songs.id` 用内部 UUID；`song.version` → `songs.origin_version`（曲目首现版本），`diff.version` → `charts.origin_version`（谱面版本）。
- `difficulties` 键映射：`standard` → `SD`，`dx` → `DX`，`utage` → `UTAGE`。**`upsert_lxns_chart` 对 UTAGE 直接返回不写入 `charts` 谱面行**（但歌曲本身与 `song_external_ids` 仍记录，方便识别纯宴会曲目 ID）。
- `level_value` → `constant_x10 = round(level_value * 10)`；`locked` 不排除 B50，`disabled=true` 才排除；`release_date` 晚于 UTC+8 当日日期标 `unreleased` 并排除 B50。

### 个人只读同步（未做真实 Token 在线活测）

- 接口：`GET https://maimai.lxns.net/api/v0/user/maimai/player/scores`，Header `X-User-Token: <个人 API Key>`。
- 字段：`type`（`standard/dx/utage`）、`level_index`（0..4）、`achievements`、`fc`（`app/ap/fcp/fc`）、`fs`（`fsdp/fsd/fsp/fs/sync`）、`dx_rating`（float 向下取整存 `rating_reported`）、`dx_score`、`play_time`。
- Token 只在单次请求函数内存中存在，不写 SQLite/settings/导出/日志。
- **实测边界**：未获用户授权的真实 LXNS 个人 Token，个人同步仅以官方 schema fixture 与 SQL 故障注入测试覆盖，未做真实在线联调。

## 2. Diving-Fish 水鱼（v0.1.2 已正式接入 OAuth 只读同步并实测）

官方文档：

- OAuth 开发文档：<https://maimai.diving-fish.com/manual/docs/developer/oauth-api-document/>
- 查分器接口文档：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- OAuth 迁移说明（旧 Developer Token 停发）：<https://maimai.diving-fish.com/manual/docs/developer/oauth-migration/>
- OAuth 快速上手：<https://maimai.diving-fish.com/manual/docs/developer/oauth-quickstart/>

### 认证与 OAuth 实现要点

- **不使用旧 Developer Token（已停发废弃）、不使用密码/Cookie 换 `jwt_token`、不使用上传成绩用的 `Import-Token`**；仅用官方 OAuth 公开客户端授权码 + PKCE S256 流程。
- 公开客户端无 `client_secret`，代码与 token/revoke 请求**一律不传 `client_secret`**（官方实测传了会报 401 `invalid_client`）。`client_id` 为公开标识 `22c9bec89eb7f742a68f8f37ee4e88b7`（应用名「MaimaiLab 舞萌成绩实验室」，控制台状态：已通过审核 / 可用）。
- 回环 `redirect_uri`：代码写死路径与协议 `http://127.0.0.1/callback`，仅端口取系统分配随机端口（官方规则：协议、主机与路径必须一致，只有端口放宽；**不能写成 `localhost`**）。
- 授权请求参数：`response_type=code`、`client_id`、`redirect_uri`、`scope="openid prober.records.read"`、`state`、`nonce`、`code_challenge`、`code_challenge_method=S256`。授权码有效期 **60 秒**且一次性使用；回环监听总超时 180 秒，前端可点「取消授权」。
- 端点从 `https://auth.diving-fish.com/.well-known/openid-configuration` 读取并强制校验 `https` 且 host 为 `auth.diving-fish.com`；实测端点为 `…/oauth/authorize`、`…/oauth/token`、`…/oauth/revoke`。浏览器打开优先查找本机 Edge（`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` 等），以复用用户已登录的 Edge 会话。

### 令牌生命周期与强制轮换

- `access_token` 有效期 **900 秒（15 分钟）**，代码提前 60 秒判定过期；`refresh_token` 有效期 **30 天**。
- **refresh_token 强制轮换（官方 4.2 规则）**：每次刷新都签发新 refresh_token 并使旧的立即作废；若复用旧 refresh_token 会被视为泄露并吊销整条令牌链。因此本程序在互斥锁内重读磁盘令牌，刷新成功后**先用 `.json.tmp` 原子 rename 把新令牌对写盘，再拿新 access_token 去请求业务接口**；业务请求遇 401 时重读文件，若已被并发流程刷新则直接用新令牌重试一次。
- 断开连接：向 `revoke` 端点发 `token`、`token_type_hint`（优先撤 refresh_token）、`client_id`，随后删除本地 `divingfish-oauth.json`；远端返回结果如实反馈。官方说明 Access Token 不查库，撤销后已签发的 access token 最长在剩余 15 分钟窗口内自然失效。

### 拉分接口、字段映射与宴会场处理

- 拉取全量成绩：`GET https://www.diving-fish.com/api/maimaidxprober/player/records`，请求头 `Authorization: Bearer <access_token>`，**不带 `qq` 或 `username` 参数**（默认取授权用户本人全量记录）。单次全量读取只调用 1 次该接口，避免按曲循环请求打爆配额。
- 响应顶层包含 `nickname`、`plate`、`rating`（水鱼报告总分）、`additional_rating`、`records` 数组。单条 `record` 实测字段：`achievements`（float）、`ds`（定数）、`dxScore`（**camelCase** DX 分）、`fc`（`fc/fcp/ap/app/""`）、`fs`（`sync/fs/fsp/fsd/fsdp/""`）、`level`（标级字符串）、`level_index`（0..4）、`level_label`、`ra`（水鱼报告该单曲 rating）、`rate`、`song_id`（int）、`type`（`"DX"`/`"SD"`，部分宴会记录也返回 `"DX"`）。
- **记录中没有曲名 `title` 和游玩时间 `play_time`**：曲名通过 `song_id` 查本地 `song_external_ids`（provider `'lxns'`）对应 `songs.title` 反查，查不到时暂以 `水鱼 #<song_id>` 占位并在补曲库后回填更新；`played_at` 允许 NULL。谱面按 `song_id` 外部 ID + `type` + `level_index` 匹配本地 `charts`；匹配不到但非宴会的记录保留为 `chart_id=NULL` 观察行，后续导入/刷新 LXNS 曲库时自动回填。
- **宴会场排除规则（v0.1.2 实机修复）**：水鱼 `type` 对部分宴会场标为 `"DX"`，但 `level` 带 `?` 或 `song_id` 在本地 LXNS 关联的歌曲没有任何 DX/SD 普通谱面（纯宴会条目，标题如 `[協]…`、`[奏]…`、`[玉]…`），且双人合作达成率可达 200%+。`is_divingfish_utage` 据此归入 `utageExcluded` 直接跳过，不入库、不计字段错误（`chart_type='UTAGE'` 时同样跳过）。普通非宴会达成率仍严格限定 `0..101.0000%`。
- **本地重算 B50**：程序不使用水鱼 B50 hint 接口，而是把同步记录并入本地同一 `select_b50` 管线按每档案分组规则重算。真实账号实测：水鱼 `rating` 报告 **16171**，本地重算 **16171**（B35 11402 + B15 4769）一致。

### 配额与官方策略限制（使用者须知）

- 官方控制台显示每位用户每日调用额度有限（本应用控制台显示每用户每日 200 次额度，应用基础额度 1000 次/日，另有换票频率限制，具体以水鱼控制台当前展示为准）。429 表示触发频率限制（`slow_down`）或当日上限；程序不做高频自动重试，前端明确提示勿连续猛点。
- 若返回 **403**：可能是缺少 scope，或用户未在水鱼查分器网页同意「查分器用户协议」。引导用户到水鱼查分器网页同意协议后再试。
- 若用户在水鱼网页开启**成绩掩码**，第三方读取到的成绩将受掩码规则影响（非程序 bug）。
- 所有同步请求由 Rust 后端 `reqwest`（rustls，开启 `blocking` feature）发出，目标主机固定为 `auth.diving-fish.com` 和 `www.diving-fish.com`（token 撤销亦在 `auth.diving-fish.com`），不向前端暴露原始 token。

## 3. DXRating 社区开源规则参考

- 站点：<https://dxrating.net/rating>，源码：<https://github.com/gekichumai/dxrating>。
- 参考其 CiRCLE `best50.ts` 分组与 AP 奖励排序口径（AP/AP+ 向下取整后 `+1` 再参与去重排序；AWMC 文字说明与开源实现在排序先后表述上有差异，已在规则文档与 UI 标注默认采用 DXRating 开源口径）。其仓库国服常量文件存在滞后，未照抄。

## 4. 离线导入与备份格式

- CSV 为 UTF-8（兼容 BOM），最小列 `song_title,chart_type,difficulty,achievement`，支持 snake/camel 别名；`dx_rating`/`rating_reported` 可回导。
- 达成率 `0..101.0000%` 以外报行错误（宴会场在 LXNS/水鱼个人同步管线单独排除，不混入普通 CSV 行）。
- 备份 `format = "maimai-lab-backup"`、`schemaVersion = 2`，还原严格预检、任一行错误整体回滚；匿名备份仅移除导出 JSON 的昵称，不改本地昵称或清理用户手写备注。
