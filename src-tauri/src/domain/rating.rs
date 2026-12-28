//! Rating calculation primitives.
//!
//! Ranking/grouping never guesses B50 groups from SD/DX chart type. The default
//! ruleset follows the DXRating open-source CiRCLE baseline (current and previous
//! major version in B15, AP/AP+ award +1 after floor). Pre-CiRCLE profiles use a
//! single-version B15 and zero AP bonus.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum B50Group {
    Old,
    New,
    Unknown,
    Excluded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingRuleset {
    pub id: String,
    pub display_name: String,
    pub cap_achievement_1e4: i64,
    pub ap_bonus: i64,
    pub old_limit: usize,
    pub new_limit: usize,
    pub prefer_reported: bool,
    pub verified: bool,
    pub notes: String,
}

impl Default for RatingRuleset {
    fn default() -> Self {
        Self {
            id: "circle_dxrating_baseline".to_string(),
            display_name: "CiRCLE 基线（DXRating 开源口径）".to_string(),
            cap_achievement_1e4: 1_005_000,
            ap_bonus: 1,
            old_limit: 35,
            new_limit: 15,
            prefer_reported: true,
            verified: true,
            notes: "系数与取整参考 DXRating/RatingCalculator 与 RemyWiki；AP/AP+ 在向下取整后 +1，并参与最佳谱面与 B15/B35 排序（DXRating best50.ts 当前实现）。国服 2027 对应 LXNS 主版本 26000，B15 覆盖 25500 与 26000 版本族。".to_string(),
        }
    }
}

impl RatingRuleset {
    pub fn for_settings(ruleset: &str, game_version_id: i64, preference: &str) -> Self {
        let mut value = Self::default();
        let pre_circle =
            ruleset == "pre_circle" || (ruleset != "circle" && game_version_id < 26000);
        if pre_circle {
            value.id = "pre_circle_single_new".to_string();
            value.display_name = "CiRCLE 前规则（单版本 B15、无 AP 加成）".to_string();
            value.ap_bonus = 0;
        }
        value.prefer_reported = preference != "estimated_first";
        value
    }
}

/// Parse a percentage string into percent*10000.
///
/// `101.0000%`, `101`, and `101.0` all become 1_010_000. More than four decimal
/// digits is rejected instead of silently rounding binary floating point.
pub fn parse_achievement(input: &str) -> Result<i64, String> {
    let raw = input.trim().trim_end_matches('%').trim();
    if raw.is_empty() {
        return Err("达成率为空".to_string());
    }
    let negative = raw.starts_with('-');
    if negative {
        return Err("达成率不能为负".to_string());
    }
    let (int_part, frac_part) = match raw.split_once('.') {
        Some((i, f)) => (i, f),
        None => (raw, ""),
    };
    if int_part.is_empty() || !int_part.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("无法解析达成率整数部分: {input}"));
    }
    if !frac_part.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("无法解析达成率小数部分: {input}"));
    }
    if frac_part.len() > 4 {
        return Err("达成率小数位超过 4 位，请确认原始数据精度".to_string());
    }
    let int_value: i64 = int_part
        .parse()
        .map_err(|_| format!("达成率整数溢出: {input}"))?;
    let mut frac = frac_part.to_string();
    while frac.len() < 4 {
        frac.push('0');
    }
    let frac_value: i64 = if frac.is_empty() {
        0
    } else {
        frac.parse().map_err(|_| "达成率小数解析失败".to_string())?
    };
    let value = int_value * 10_000 + frac_value;
    if value > 1_010_000 {
        return Err("达成率超过 101.0000%".to_string());
    }
    Ok(value)
}

/// Rank coefficient multiplied by 10 to keep the table integer-only.
pub fn coefficient_x10(achievement_1e4: i64) -> i64 {
    let a = achievement_1e4;
    // Boundary-before-next-rank special coefficients are exact-value rules.
    if a >= 1_005_000 {
        224
    } else if a == 1_004_999 {
        222
    } else if a >= 1_000_000 {
        216
    } else if a == 999_999 {
        214
    } else if a >= 995_000 {
        211
    } else if a >= 990_000 {
        208
    } else if a == 989_999 {
        206
    } else if a >= 980_000 {
        203
    } else if a >= 970_000 {
        200
    } else if a == 969_999 {
        176
    } else if a >= 940_000 {
        168
    } else if a >= 900_000 {
        152
    } else if a >= 800_000 {
        136
    } else if a == 799_999 {
        128
    } else if a >= 750_000 {
        120
    } else if a >= 700_000 {
        112
    } else if a >= 600_000 {
        96
    } else if a >= 500_000 {
        80
    } else if a >= 400_000 {
        64
    } else if a >= 300_000 {
        48
    } else if a >= 200_000 {
        32
    } else if a >= 100_000 {
        16
    } else {
        0
    }
}

pub fn is_ap(fc: Option<&str>) -> bool {
    matches!(
        fc.map(|s| s.trim().to_uppercase()).as_deref(),
        Some("AP") | Some("AP+") | Some("APP") | Some("ALL PERFECT")
    )
}

/// Compute one chart rating. `constant_x10` is 147 for level constant 14.7.
pub fn single_rating(
    constant_x10: Option<i64>,
    achievement_1e4: i64,
    fc: Option<&str>,
    ruleset: &RatingRuleset,
) -> Option<i64> {
    let c = constant_x10?;
    if c <= 0 || !(0..=1_010_000).contains(&achievement_1e4) {
        return None;
    }
    let capped = achievement_1e4.min(ruleset.cap_achievement_1e4);
    let coef_x10 = coefficient_x10(capped);
    // c/10 * capped/1_000_000 * coef/10 = numerator / 100_000_000.
    let base = (c as i128 * capped as i128 * coef_x10 as i128) / 100_000_000_i128;
    let bonus = if ruleset.ap_bonus > 0 && is_ap(fc) {
        ruleset.ap_bonus as i128
    } else {
        0
    };
    Some((base + bonus) as i64)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreCandidate {
    pub score_id: String,
    pub chart_id: String,
    pub group_kind: B50Group,
    pub title: String,
    pub difficulty_index: i64,
    pub level_display: Option<String>,
    pub constant_x10: Option<i64>,
    pub achievement_1e4: i64,
    pub fc: Option<String>,
    pub reported_rating: Option<i64>,
    pub played_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct B50Item {
    pub group: B50Group,
    pub rank_position: usize,
    pub score_id: String,
    pub chart_id: String,
    pub title: String,
    pub difficulty_index: i64,
    pub level_display: Option<String>,
    pub constant_x10: Option<i64>,
    pub achievement_1e4: i64,
    pub rating: i64,
    pub reported_rating: Option<i64>,
    pub rating_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct B50Result {
    pub old: Vec<B50Item>,
    pub new: Vec<B50Item>,
    pub old_total: i64,
    pub new_total: i64,
    pub total: i64,
    pub eligible_chart_count: usize,
    pub unknown_group_count: usize,
    pub missing_constant_count: usize,
    pub coverage: String,
}

fn effective_rating(c: &ScoreCandidate, ruleset: &RatingRuleset) -> Option<(i64, String)> {
    let computed = single_rating(c.constant_x10, c.achievement_1e4, c.fc.as_deref(), ruleset);
    let reported = c.reported_rating.filter(|v| *v > 0);
    if ruleset.prefer_reported {
        if let Some(value) = reported {
            return Some((value, "reported".to_string()));
        }
        computed.map(|v| (v, "estimated".to_string()))
    } else {
        if let Some(value) = computed {
            return Some((value, "estimated".to_string()));
        }
        reported.map(|v| (v, "reported_fallback".to_string()))
    }
}

fn best_per_chart(candidates: Vec<ScoreCandidate>, ruleset: &RatingRuleset) -> Vec<B50Item> {
    use std::collections::HashMap;
    let mut best: HashMap<String, (ScoreCandidate, i64, String)> = HashMap::new();
    for c in candidates {
        if !matches!(c.group_kind, B50Group::Old | B50Group::New) {
            continue;
        }
        let Some((rating, source)) = effective_rating(&c, ruleset) else {
            continue;
        };
        let replace = match best.get(&c.chart_id) {
            None => true,
            Some((old, old_rating, _)) => {
                rating > *old_rating
                    || (rating == *old_rating && c.achievement_1e4 > old.achievement_1e4)
                    || (rating == *old_rating
                        && c.achievement_1e4 == old.achievement_1e4
                        && c.played_at.as_deref().unwrap_or("")
                            > old.played_at.as_deref().unwrap_or(""))
            }
        };
        if replace {
            best.insert(c.chart_id.clone(), (c, rating, source));
        }
    }

    best.into_values()
        .map(|(c, rating, source)| B50Item {
            group: c.group_kind,
            rank_position: 0,
            score_id: c.score_id,
            chart_id: c.chart_id,
            title: c.title,
            difficulty_index: c.difficulty_index,
            level_display: c.level_display,
            constant_x10: c.constant_x10,
            achievement_1e4: c.achievement_1e4,
            rating,
            reported_rating: c.reported_rating,
            rating_source: source,
        })
        .collect()
}

fn rank_group(mut items: Vec<B50Item>, group: B50Group, limit: usize) -> (Vec<B50Item>, i64) {
    items.sort_by(|a, b| {
        b.rating
            .cmp(&a.rating)
            .then_with(|| b.achievement_1e4.cmp(&a.achievement_1e4))
            .then_with(|| a.title.cmp(&b.title))
    });
    items.truncate(limit);
    let total = items.iter().map(|i| i.rating).sum();
    for (idx, item) in items.iter_mut().enumerate() {
        item.group = group;
        item.rank_position = idx + 1;
    }
    (items, total)
}

pub fn select_b50(candidates: Vec<ScoreCandidate>, ruleset: &RatingRuleset) -> B50Result {
    use std::collections::HashSet;
    let mut unknown_charts = HashSet::new();
    let mut eligible_charts = HashSet::new();
    let mut missing_charts = HashSet::new();
    for c in &candidates {
        if c.group_kind == B50Group::Unknown {
            unknown_charts.insert(c.chart_id.clone());
        }
        if matches!(c.group_kind, B50Group::Old | B50Group::New) {
            eligible_charts.insert(c.chart_id.clone());
            if effective_rating(c, ruleset).is_none() {
                missing_charts.insert(c.chart_id.clone());
            }
        }
    }
    let unknown_group_count = unknown_charts.len();
    let eligible_chart_count = eligible_charts.len();
    let missing_constant_count = missing_charts.len();

    let all = best_per_chart(candidates, ruleset);
    let old_input: Vec<_> = all
        .iter()
        .filter(|i| i.group == B50Group::Old)
        .cloned()
        .collect();
    let new_input: Vec<_> = all
        .iter()
        .filter(|i| i.group == B50Group::New)
        .cloned()
        .collect();
    let (old, old_total) = rank_group(old_input, B50Group::Old, ruleset.old_limit);
    let (new, new_total) = rank_group(new_input, B50Group::New, ruleset.new_limit);
    let total = old_total + new_total;
    let coverage = if old.len() < ruleset.old_limit || new.len() < ruleset.new_limit {
        "partial".to_string()
    } else if unknown_group_count > 0 || missing_constant_count > 0 {
        "estimated_with_gaps".to_string()
    } else {
        "complete_estimate".to_string()
    };

    B50Result {
        old,
        new,
        old_total,
        new_total,
        total,
        eligible_chart_count,
        unknown_group_count,
        missing_constant_count,
        coverage,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationResult {
    pub before_total: i64,
    pub after_total: i64,
    pub delta: i64,
    pub group: B50Group,
    pub target_rating: Option<i64>,
    pub replaced_rank: Option<usize>,
    pub note: String,
}

/// Simulate one chart target.
fn now_iso_for_simulation() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn simulate_target(
    current: B50Result,
    mut candidates: Vec<ScoreCandidate>,
    chart_id: &str,
    target_achievement_1e4: i64,
    target_fc: Option<&str>,
    ruleset: &RatingRuleset,
) -> Result<SimulationResult, String> {
    let best_existing = candidates
        .iter()
        .filter(|c| c.chart_id == chart_id)
        .filter_map(|c| effective_rating(c, ruleset).map(|(r, _)| (c, r)))
        .max_by_key(|(c, r)| (*r, c.achievement_1e4))
        .map(|(c, _)| c.clone());
    let base = best_existing.ok_or_else(|| "未找到具有可计算 Rating 的目标谱面".to_string())?;
    if !matches!(base.group_kind, B50Group::Old | B50Group::New) {
        return Err("该谱面缺少可靠的 B50 分组，不能模拟正式 B50 替换".to_string());
    }
    let target_rating = single_rating(
        base.constant_x10,
        target_achievement_1e4,
        target_fc.or(base.fc.as_deref()),
        ruleset,
    );
    let target_rating = match target_rating {
        Some(v) => v,
        None => return Err("缺少有效定数，且来源未提供单曲 Rating，无法估算".to_string()),
    };

    candidates.retain(|c| c.chart_id != chart_id);
    let mut simulated = base.clone();
    simulated.achievement_1e4 = target_achievement_1e4;
    simulated.fc = target_fc.map(str::to_string).or_else(|| base.fc.clone());
    simulated.reported_rating = None;
    simulated.played_at = Some(now_iso_for_simulation());
    candidates.push(simulated);
    let next = select_b50(candidates, ruleset);
    let group = base.group_kind;
    let replaced_rank = match group {
        B50Group::Old => current
            .old
            .iter()
            .find(|i| i.chart_id == chart_id)
            .map(|i| i.rank_position),
        B50Group::New => current
            .new
            .iter()
            .find(|i| i.chart_id == chart_id)
            .map(|i| i.rank_position),
        _ => None,
    };
    let after_total = next.total;
    let delta = after_total - current.total;
    let note = if delta <= 0 {
        "目标成绩不会提高当前 B50 总分；可能未超过组内最低项或目标低于现有最佳。".to_string()
    } else if replaced_rank.is_some() {
        "已按同一谱面更新后重新排序，未重复占用 B50 名额。".to_string()
    } else {
        "该谱面当前不在 B50 中，模拟其超过组内门槛后的净增量。".to_string()
    };
    Ok(SimulationResult {
        before_total: current.total,
        after_total,
        delta,
        group,
        target_rating: Some(target_rating),
        replaced_rank,
        note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_exact_decimal_without_float_error() {
        assert_eq!(parse_achievement("101.0000%").unwrap(), 1_010_000);
        assert_eq!(parse_achievement("100.5").unwrap(), 1_005_000);
        assert_eq!(parse_achievement("99.9999").unwrap(), 999_999);
        assert!(parse_achievement("100.12345").is_err());
        assert!(parse_achievement("101.0001").is_err());
    }

    #[test]
    fn computes_public_examples() {
        let r = RatingRuleset::default();
        assert_eq!(single_rating(Some(147), 1_005_000, None, &r), Some(330));
        assert_eq!(single_rating(Some(147), 1_000_000, None, &r), Some(317));
        assert_eq!(single_rating(Some(147), 995_000, None, &r), Some(308));
        assert_eq!(single_rating(Some(137), 1_004_999, None, &r), Some(305));
        assert_eq!(single_rating(Some(147), 1_010_000, None, &r), Some(330));
        assert_eq!(
            single_rating(Some(147), 1_005_000, Some("AP+"), &r),
            Some(331)
        );
        assert_eq!(single_rating(None, 1_005_000, None, &r), None);
    }

    fn candidate(chart: &str, group: B50Group, ach: i64, rating: i64) -> ScoreCandidate {
        ScoreCandidate {
            score_id: format!("s-{chart}"),
            chart_id: chart.to_string(),
            group_kind: group,
            title: chart.to_string(),
            difficulty_index: 3,
            level_display: Some("14".to_string()),
            constant_x10: Some(140),
            achievement_1e4: ach,
            fc: None,
            reported_rating: Some(rating),
            played_at: None,
        }
    }

    #[test]
    fn limits_groups_and_deduplicates_charts() {
        let r = RatingRuleset::default();
        let mut cs = Vec::new();
        for i in 0..40 {
            cs.push(candidate(
                &format!("o{i}"),
                B50Group::Old,
                990_000 + i,
                280 + i.min(20),
            ));
        }
        for i in 0..20 {
            cs.push(candidate(
                &format!("n{i}"),
                B50Group::New,
                990_000 + i,
                270 + i.min(20),
            ));
        }
        cs.push(candidate("dup", B50Group::Old, 970_000, 250));
        cs.push(candidate("dup", B50Group::Old, 1_005_000, 330));
        let result = select_b50(cs, &r);
        assert_eq!(result.old.len(), 35);
        assert_eq!(result.new.len(), 15);
        assert_eq!(result.old[0].chart_id, "dup");
        assert_eq!(result.old[0].rating, 330);
        assert_eq!(result.total, result.old_total + result.new_total);
    }

    #[test]
    fn best_chart_choice_prefers_effective_rating_over_achievement() {
        let r = RatingRuleset::default();
        let mut ap = candidate("c14_7", B50Group::Old, 950_000, 0);
        ap.reported_rating = None;
        ap.constant_x10 = Some(147);
        ap.fc = Some("AP".into());
        let mut non_ap = ap.clone();
        non_ap.achievement_1e4 = 950_001;
        non_ap.fc = None;
        assert_eq!(single_rating(Some(147), 950_000, Some("AP"), &r), Some(235));
        assert_eq!(single_rating(Some(147), 950_001, None, &r), Some(234));
        let result = select_b50(vec![non_ap, ap], &r);
        assert_eq!(result.old.len(), 1);
        assert_eq!(result.old[0].achievement_1e4, 950_000);
        assert_eq!(result.eligible_chart_count, 1);

        let mut reported_low = candidate("c_report", B50Group::Old, 990_000, 200);
        reported_low.constant_x10 = Some(130); // estimated ~209, but reported=200 is selected first by default
        let pref_default = select_b50(vec![reported_low.clone()], &r);
        assert_eq!(pref_default.old[0].rating, 200);
        let est_first = select_b50(
            vec![reported_low],
            &RatingRuleset::for_settings("auto", 26000, "estimated_first"),
        );
        assert!(est_first.old[0].rating > 200);
    }

    #[test]
    fn unknown_group_is_not_guessed_from_chart_type() {
        let r = RatingRuleset::default();
        let result = select_b50(vec![candidate("x", B50Group::Unknown, 1_005_000, 330)], &r);
        assert_eq!(result.total, 0);
        assert_eq!(result.unknown_group_count, 1);
        assert_eq!(result.coverage, "partial");
    }
}
