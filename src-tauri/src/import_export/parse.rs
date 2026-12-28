use crate::domain::rating::parse_achievement;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

fn deserialize_opt_string<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    Ok(match value {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => {
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        }
        Some(Value::Number(n)) => Some(n.to_string()),
        Some(other) => Some(other.to_string()),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreInput {
    #[serde(default, alias = "songTitle", alias = "title")]
    pub song_title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default, alias = "chartType")]
    pub chart_type: Option<String>,
    #[serde(default, alias = "difficultyIndex")]
    pub difficulty_index: Option<i64>,
    #[serde(
        default,
        alias = "difficultyLabel",
        deserialize_with = "deserialize_opt_string"
    )]
    pub difficulty: Option<String>,
    #[serde(default, deserialize_with = "deserialize_opt_string")]
    pub achievement: Option<String>,
    #[serde(default, alias = "achievement1e4")]
    pub achievement_1e4: Option<i64>,
    #[serde(default, alias = "playedAt")]
    pub played_at: Option<String>,
    #[serde(default, alias = "dxScore")]
    pub dx_score: Option<i64>,
    #[serde(default)]
    pub fc: Option<String>,
    #[serde(default)]
    pub fs: Option<String>,
    #[serde(default, alias = "sourceKind")]
    pub source_kind: Option<String>,
    #[serde(default, alias = "externalEventId")]
    pub external_event_id: Option<String>,
    #[serde(default, alias = "reportedRating", alias = "dx_rating")]
    pub rating_reported: Option<i64>,
}

impl ScoreInput {
    pub fn normalized_chart_type(&self) -> String {
        let raw = self.chart_type.clone().unwrap_or_else(|| "SD".to_string());
        match raw.trim().to_uppercase().as_str() {
            "DX" | "DX_CHART" => "DX".to_string(),
            "UTAGE" | "BUDDY" => "UTAGE".to_string(),
            _ => "SD".to_string(),
        }
    }

    pub fn normalized_difficulty(&self) -> Result<i64, String> {
        if let Some(i) = self.difficulty_index {
            if (0..=4).contains(&i) {
                return Ok(i);
            }
            return Err(format!("difficulty_index 必须在 0..=4，实际为 {i}"));
        }
        let label = self.difficulty.clone().unwrap_or_default();
        let normalized = label.trim().to_uppercase();
        let idx = match normalized.as_str() {
            "BASIC" | "BSC" | "GREEN" | "0" => 0,
            "ADVANCED" | "ADV" | "YELLOW" | "1" => 1,
            "EXPERT" | "EXP" | "RED" | "2" => 2,
            "MASTER" | "MAS" | "PURPLE" | "3" => 3,
            "RE:MASTER" | "REMASTER" | "REM" | "WHITE" | "4" => 4,
            _ => return Err(format!("无法识别难度: {label}")),
        };
        Ok(idx)
    }

    pub fn normalized_achievement(&self) -> Result<i64, String> {
        if let Some(v) = self.achievement_1e4 {
            if (0..=1_010_000).contains(&v) {
                return Ok(v);
            }
            return Err("achievement_1e4 超出 0..=1010000".to_string());
        }
        let text = self
            .achievement
            .clone()
            .ok_or_else(|| "缺少 achievement 或 achievement_1e4".to_string())?;
        parse_achievement(&text)
    }

    pub fn normalized_played_at(&self) -> Result<Option<String>, String> {
        match self
            .played_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            None => Ok(None),
            Some(value) => chrono::DateTime::parse_from_rfc3339(value)
                .map(|dt| Some(dt.to_utc().to_rfc3339()))
                .map_err(|_| format!("played_at 不是有效的 ISO 8601/RFC3339 时间: {value}")),
        }
    }
}

pub fn normalize_fc(value: Option<&str>) -> Option<String> {
    let raw = value?.trim().to_uppercase();
    match raw.as_str() {
        "" | "NONE" | "NULL" => None,
        "APP" | "AP+" | "AP_PLUS" => Some("AP+".to_string()),
        "AP" | "ALL PERFECT" => Some("AP".to_string()),
        "FCP" | "FC+" | "FC_PLUS" | "FULL COMBO+" => Some("FC+".to_string()),
        "FC" | "FULL COMBO" => Some("FC".to_string()),
        other => Some(other.to_string()),
    }
}

pub fn normalize_fs(value: Option<&str>) -> Option<String> {
    let raw = value?.trim().to_uppercase();
    match raw.as_str() {
        "" | "NONE" | "NULL" => None,
        "FSDP" | "FDX+" => Some("FDX+".to_string()),
        "FSD" | "FDX" => Some("FDX".to_string()),
        "FSP" | "FS+" => Some("FS+".to_string()),
        "FS" => Some("FS".to_string()),
        "SYNC" | "SYNC PLAY" => Some("SYNC".to_string()),
        other => Some(other.to_string()),
    }
}

pub fn normalize_title(title: &str) -> String {
    title
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn csv_escape(value: &str) -> String {
    let dangerous = matches!(value.chars().next(), Some('=' | '+' | '-' | '@'));
    let needs_quote = value.contains([',', '"', '\n', '\r']) || dangerous;
    let mut v = if dangerous {
        format!("'{value}")
    } else {
        value.to_string()
    };
    if needs_quote {
        v = format!("\"{}\"", v.replace('"', "\"\""));
    }
    v
}
