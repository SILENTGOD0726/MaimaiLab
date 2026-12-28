# 数据来源与接口核对

核对日期：**2026-12-28（UTC+8）**。核对环境为开发云主机，不是用户 Windows 账号；未使用任何个人 Token、好友码或私有成绩。

## 1. LXNS 落雪咖啡屋

文档：

- API：<https://maimai.lxns.net/docs/api/maimai>
- 开发者指南：<https://maimai.lxns.net/docs/developer-guide>
- OAuth：<https://maimai.lxns.net/docs/oauth-guide>

Base URL：

```text
https://maimai.lxns.net/api/v0
```

### 2026-12-28 无凭据实测

| 接口 | 方法 | HTTP | 实测大小 | 结果 |
|---|---:|---:|---:|---|
| `/maimai/song/list?notes=true` | GET | 200 | 1,487,646 B | 顶层键 `songs`、`genres`、`versions`；`songs` 为 1376 项 |
| `/maimai/alias/list` | GET | 200 | 76,953 B | 顶层 `aliases`，示例项含 `song_id` 与别名数组 |
| `https://www.diving-fish.com/api/maimaidxprober/music_data` | GET | 200 | 947,182 B | 水鱼公共曲库为数组，首项含 `id/title/type/ds/level/cids/charts` |

以上只证明当时公共结构可访问，不代表服务条款、限流或许可长期不变。正式发布前需再次核对服务条款和数据许可。

### 已实现字段映射

LXNS `song/list`：

```text
id, title, artist, genre, bpm, version, release_date, locked, disabled
difficulties.standard[] / difficulties.dx[] / difficulties.utage[]
  type, difficulty, level, level_value, note_designer, version,
  release_date, locked, disabled,
  notes.total/tap/hold/slide/touch/break
```

本地映射：

- `songs.id` 使用本地 UUID；`song_external_ids(provider='lxns', external_id=song.id)` 保存字符串 ID，避免 JS 大整数风险。
- `standard` → `SD`，`dx` → `DX`，宴会场结构 → `UTAGE` 且不纳入 B50。
- `difficulty` 0–4 映射 BASIC/ADVANCED/EXPERT/MASTER/Re:MASTER。
- `level_value` 暂按数值定数×10写入 `chart_revisions.constant_x10`，但必须用已知谱面抽样复核；若官方语义是显示等级而非定数，应停止作为精确 Rating 计算依据。
- `version/release_date` 保存到谱面版本和发行日期；B50 新旧组不直接用 SD/DX 或歌曲首次版本猜测。

个人只读接口：

```text
GET /user/maimai/player
GET /user/maimai/player/scores
Header: X-User-Token: <用户自行生成的个人 API Key>
```

成绩字段按文档兼容：

```text
id, song_name, level, level_index, achievements, fc, fs,
dx_score, dx_star, dx_rating, rate, type, play_time,
upload_time, last_played_time
```

实现策略：

- 同时检查 HTTP 状态、业务 `success` 和 `data` 类型。
- `401/403` 提示重新授权；`429` 优先读取 `Retry-After`，当前手动同步不自动重试。
- 限流保守按 ≤1 请求/秒、并发 1；不做页面切换自动请求。
- Token 不写入 SQLite、日志、崩溃栈或导出文件；v0.1 仅进程内存保存。
- 私有接口在没有真实 Token 和用户明确授权前标记为 **未实测**。

开发者 API（如 `/maimai/player/{friend_code}/bests`）不是 v0.1 依赖；没有合法开发者凭据时不实现。

## 2. Diving-Fish 水鱼

文档：

- 旧接口说明：<https://maimai.diving-fish.com/manual/docs/developer/zh-api-document/>
- OAuth 迁移：<https://maimai.diving-fish.com/manual/docs/developer/oauth-migration/>
- OAuth API：<https://maimai.diving-fish.com/manual/docs/developer/oauth-api-document/>
- OIDC Discovery：`https://auth.diving-fish.com/.well-known/openid-configuration`

Base URL：

```text
https://www.diving-fish.com/api/maimaidxprober
```

已核对公共 `GET /music_data` 可访问。其 `id`、`ds[]`、`cids[]`、`charts.notes[]` 与 LXNS 结构不同：

- 水鱼 ID 是字符串，不能与 LXNS 数字 ID 直接取模或机械相等合并。
- `charts.notes` 数组顺序需按水鱼文档映射 TAP/HOLD/SLIDE/TOUCH/BREAK。
- 跨源匹配必须经过 `chart_mappings` 的置信度和人工确认；同名但类型/难度/版本不同不得自动合并。

旧 Developer Token 端点计划停止时间以官方迁移文档为准（需求文档记录为 **2027-01-01 00:00 北京时间**）。本项目不依赖旧 `/dev/player/records` 等端点。新 OAuth/PKCE 尚未完成，当前提供 CSV/JSON 手动迁移路径。

## 3. DXRating 社区元数据（可选）

- 开发者页面：<https://dxrating.net/developers>
- 数据：`https://miruku.dxrating.net/api/v1/dxdata`
- Rating 规则参考：<https://dxrating.net/zh-hans/rating>

可用于别名、版本、稳定 ID、社区谱面标签和 ETag 缓存。标签不是官方结论，也不代表玩家实际失误。v0.1 未接入该数据源，避免在许可和 CN 可用性未复核前打包整库。

## 4. 离线导入格式

CSV 为 UTF-8（兼容 BOM），最小列：

```text
source,song_title,chart_type,difficulty,achievement,played_at
```

可空扩展列：

```text
artist,dx_score,fc,fs,difficulty_index
```

JSON 顶层可为数组，或：

```json
{ "format": "maimailab-import-v1", "scores": [] }
```

空值与 0 分区分：缺字段写 `NULL`；明确的 0 达成率/0 DX 分按 0 保存。

## 5. 禁止事项

- 不请求机台、微信内嵌接口或非公开私有 API。
- 不把用户 Token 发到 MaimaiLab 之外的服务器。
- 不缓存或分发官方曲绘、音频、歌词、谱面正文。
- 不把公共曲库响应中的未知字段丢弃后声称完全兼容；未知字段保留策略后续通过原始快照表完善。
