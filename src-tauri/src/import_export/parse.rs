use crate::domain::rating::parse_achievement;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreInput {
    pub song_title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub chart_type: Option<String>,
    #[serde(default)]
    pub difficulty_index: Option<i64>,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub achievement: Option<String>,
    #[serde(default)]
    pub achievement_1e4: Option<i64>,
    #[serde(default)]
    pub played_at: Option<String>,
    #[serde(default)]
    pub dx_score: Option<i64>,
    #[serde(default)]
    pub fc: Option<String>,
    #[serde(default)]
    pub fs: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub external_event_id: Option<String>,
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
        }
        let label = self.difficulty.clone().unwrap_or_default();
        let normalized = label.trim().to_uppercase();
        let idx = match normalized.as_str() {
            "BASIC" | "BSC" | "GREEN" | "0" => 0,
            "ADVANCED" | "ADV" | "YELLOW" | "1" => 1,
            "EXPERT" | "EXP" | "RED" | "2" => 2,
            "MASTER" | "MAS" | "PURPLE" | "3" => 3,
            "RE:MASTER" | "REM" | "REMASTER" | "WHITE" | "4" => 4,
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
}

pub fn normalize_title(title: &str) -> String {
    title
        .trim()
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect()
}

pub fn csv_escape(value: &str) -> String {
    let dangerous = matches!(value.chars().next(), Some('=' | '+' | '-' | '@'));
    let needs_quote = value.contains([',', '"', '\n', '\r']);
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
