# Rating 与 B50 规则记录

更新日期：**2026-12-28（UTC+8）**  
状态：**公式与版本分组多源核对已实现；AP+1 的入选排序先后存在社区口径差异，默认采用 DXRating 开源实现并在界面明示。**  
实现位置：`src-tauri/src/domain/rating.rs`、`src/domain/rating.ts`、`src-tauri/src/db.rs`。

## 1. 国服版本坐标（已交叉核对）

- 国服“舞萌DX 2027”（CiRCLE 世代）已于 **2026-12-16** 上线（AWMC 记录与 LXNS 曲库 `release_date` 样本一致）。
- LXNS `version` 主版本族：`25000 = 舞萌DX 2025`、`25500 = 舞萌DX 2026`、`26000 = 舞萌DX 2027`。
- `25501…25506` 等是同一主版本下的增量批次：本程序以 `version_family(v) = if v >= 10000 { (v/100)*100 } else { v }` 归入 `25500`，避免把同一版本的后续批次误算成“下一主版本”。

参考来源：

- LXNS 官方 API 文档与公共曲库：<https://maimai.lxns.net/docs/api/maimai>、<https://maimai.lxns.net/api/v0/maimai/song/list?notes=true>
- AWMC 规则与 Bot 说明：<https://wiki.awmc.team/guide/bot/advanced>
- RemyWiki Rating 规则：<https://silentblue.remywiki.com/maimai_DX:Rating>
- Gamerch Re:MASTER 收录规则脚注：<https://gamerch.com/maimai/533647>
- DXRating 开源实现（`best50.ts`）：<https://github.com/gekichumai/dxrating>

注意：DXRating 仓库中 `region-versions.ts` 的国服常量截至核对时仍停在旧版本，不能直接抄作当前国服版本；本程序以 LXNS 当前版本和国服上线信息为准。

## 2. 单曲 Rating 公式与系数

整数精确计算（达成率以 `achievement_1e4` 存储，避免浮点误差）：

```text
floor(定数 × min(达成率, 100.5%) × 评级系数) + AP 奖励（若当前规则启用）
```

| 达成率 | Rank | 系数 |
|---:|---|---:|
| ≥100.5000% | SSS+ | 22.4 |
| ≥100.0000% | SSS | 21.6 |
| ≥99.5000% | SS+ | 21.1 |
| ≥99.0000% | SS | 20.8 |
| ≥98.0000% | S+ | 20.3 |
| ≥97.0000% | S | 20.0 |
| ≥94.0000% | AAA | 16.8 |
| ≥90.0000% | AA | 15.2 |
| ≥80.0000% | A | 13.6 |

精确等值边界特殊系数：`100.4999% → 22.2`、`99.9999% → 21.4`、`98.9999% → 20.6`、`96.9999% → 17.6`、`79.9999% → 12.8`。这些边界只比较整数 `achievement_1e4`，不使用浮点 `>=` 近似。

参考：CRITLOG（页面核对日期 2026-11-07、更新 2026-12-09）<https://critlog.me/maimai/articles/maimai-rating-dx-score> 与 DXRating <https://dxrating.net/rating>。

算例（定数 14.7）：100.5000% = 330（AP 未加成基础值），99.5000% = 308；启用 AP+1 时 100.5000% AP 基础 floor 后加 1（例如 330→331 或对应基础值加 1）。注意：例如定数 14.7 下 `95.0000% AP` 为 235，而 `95.0001%` 非 AP 为 234——本程序按有效 Rating 选最佳，因此选前者而不是后者。

## 3. CiRCLE 与前 CiRCLE 的 B15 规则

- `auto`（默认）：当设置的游戏主版本族 `>= 26000` 时采用 CiRCLE 模式：当前主版本族与前一主版本族进入 `new`（B15），更早进入 `old`（B35）。国服 2027 即当前族 `26000`、前一主版本族 `25500`。
- `pre_circle`：只将当前主版本族归入 `new`，AP 加成为 `0`。设置版本为 25500 等较早版本且规则为 `auto` 时也走此模式。
- `circle`：强制使用双版本族 B15 和 AP+1（供提前切换规则或跨服测试使用）。
- SD/DX 谱面类型与新旧组无关，绝不按类型猜分组。

### 谱面版本、补谱与排除项

LXNS 中 `song.version` 是曲目首次出现版本，`diff.version` 是具体谱面首次出现/变更版本：

- 非 Re:MASTER 谱面按谱面自身的 `diff.version` 所属版本族判断新旧。
- Re:MASTER（难度索引 4）若谱面版本晚于曲目收录版本（后补 Re:MASTER，`origin_version > song_version_id`），按曲目自身收录版本分组（Gamerch 收录脚注口径）。
- `utage`（宴会场，固定 `level_index=0`）不建普通谱面、不进入 B50。
- `song.disabled=true` 或 `availability` 为 `disabled/unreleased/excluded`，以及配信日期晚于 UTC+8 当日的谱面排除。文档中配信时点按 UTC+8 当日 07:00 说明；本地日期比较使用保守的 UTC+8 日历日。
- `locked=true` 仅表示游戏内谱面需要解锁，**不等于玩家没解锁，也不等于 B50 排除**。本程序不排除 `locked` 或 `availability='locked'`。
- 用户可在曲库详情抽屉手动覆盖单谱面分组，或设回 `auto`。手动覆盖存于 `profile_chart_groups.manual_override=1`，不会被自动重算覆盖；不同 profile 互不污染。
- `unknown` 分组不进入正式 B50，只计入唯一谱面覆盖提示。

## 4. AP/AP+ +1 的“先后”争议（重要边界）

来源存在差异，**不能声称官方文档逐字确认了唯一顺序**：

1. AWMC Wiki 文字表述为“先选 B50，再给入选 AP 加 1”。
2. RemyWiki 写明 Gen 3.5 / CiRCLE 前一版本仍算新曲且 AP/AP+ +1，但措辞未完全明确先选还是加完再排。
3. **DXRating 开源代码** `packages/maimai-domain/src/best50.ts` 的 `calculateRatingAward` 将 AP/AP+ `+1` 加在向下取整后的 `ratingAwardValue` 上，随后的 `byRatingDesc` 与去重/排序直接使用这个含加成的值。

本程序默认采用 **DXRating 当前开源口径**：AP+1 已包含在用于同谱面最佳选择和 B35/B15 排序的有效值里。若来源返回 `dx_rating` 已含 AP 奖励，默认“优先来源 Rating”不会重复加 1；若切到 `estimated_first`，则由本地公式统一估算（CiRCLE 规则加 `ap_bonus=1`，pre-CiRCLE 为 0）。水鱼/LXNS 的 `dx_rating` 字段均按该上游已经计算好的单曲值保存，不二次叠加。

## 5. 模拟器

- 前端 `simulateChart` 只移除目标 `chartId` 的现有候选并推入一条模拟候选，不修改传入数组、不改写其他历史记录，不写数据库。
- 目标 FC 选择可显式选择“保持最佳记录 FC”“无 FC”“FC”“FC+”“AP”“AP+”，避免把空值与“保持不变”混淆。
- 桌面设置页与 B50 页当前用前端同构规则即时计算，保证拖动滑条流畅；Rust `rating.rs` 持久化口径与前端共用测试算例，后续可增加独立模拟 Tauri 命令统一入口。
