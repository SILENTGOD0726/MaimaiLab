#!/usr/bin/env bash
# 在不安装 Tauri/GTK 桌面系统依赖的情况下，编译并测试可移植的 Rust 领域、解析和 SQLite 数据层。
set -euo pipefail

if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1090
  source "$HOME/.cargo/env"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d /tmp/maimai-core-check.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/src" "$WORK/tests"

cat > "$WORK/Cargo.toml" <<'EOF'
[package]
name = "maimai-core-check"
version = "0.0.0"
edition = "2021"

[lib]
path = "src/lib.rs"

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rusqlite = { version = "0.32", features = ["bundled", "chrono"] }
chrono = { version = "0.4", features = ["serde"] }
reqwest = { version = "0.12", default-features = false, features = ["rustls-tls", "json"] }
sha2 = "0.10"
hex = "0.4"
uuid = { version = "1", features = ["v4", "serde"] }
EOF

cat > "$WORK/src/lib.rs" <<EOF
pub mod domain {
    #[path = "$ROOT/src-tauri/src/domain/rating.rs"]
    pub mod rating;
}

pub mod import_export {
    pub mod parse {
        #[path = "$ROOT/src-tauri/src/import_export/parse.rs"]
        pub mod inner;
        pub use inner::*;
    }
}

pub mod providers {
    #[path = "$ROOT/src-tauri/src/providers/mod.rs"]
    pub mod inner;
    pub use inner::*;
}

pub mod db {
    #[path = "$ROOT/src-tauri/src/db.rs"]
    pub mod inner;
    pub use inner::*;
}
EOF

cat > "$WORK/tests/db_flow.rs" <<'EOF'
use maimai_core_check::db::*;
use maimai_core_check::import_export::parse::ScoreInput;

#[test]
fn demo_import_duplicate_goal_and_settings_flow() {
    let path = std::env::temp_dir().join(format!("maimailab-ci-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let conn = open_database(&path).unwrap();
    let profile = seed_demo(&conn).unwrap();

    let initial = bundle(&conn).unwrap();
    assert_eq!(initial["scores"].as_array().unwrap().len(), 50);
    assert_eq!(initial["b50"]["old"].as_array().unwrap().len(), 35);
    assert_eq!(initial["b50"]["new"].as_array().unwrap().len(), 15);

    let input: ScoreInput = serde_json::from_value(serde_json::json!({
        "song_title": "CI Test Song",
        "chart_type": "DX",
        "difficulty_index": 3,
        "achievement": "100.5000",
        "played_at": "2026-12-28T20:00:00+08:00",
        "fc": "AP+"
    }))
    .unwrap();
    let report = import_records(&conn, &profile, vec![input.clone()], "csv").unwrap();
    assert_eq!(report["inserted"], 1);
    assert_eq!(report["unresolvedCharts"], 1);

    let duplicate = import_records(&conn, &profile, vec![input], "csv").unwrap();
    assert_eq!(duplicate["inserted"], 0);
    assert_eq!(duplicate["duplicates"], 1);

    let goal = add_goal(&conn, &profile, serde_json::json!({"title": "CI goal"})).unwrap();
    update_goal(
        &conn,
        goal["id"].as_str().unwrap(),
        serde_json::json!({"status": "done"}),
    )
    .unwrap();

    let settings = update_settings(
        &conn,
        &profile,
        serde_json::json!({"theme": "light", "allowRemoteCatalog": false}),
    )
    .unwrap();
    assert_eq!(settings["settings"]["theme"], "light");
    assert_eq!(settings["settings"]["allowRemoteCatalog"], false);

    let after = bundle(&conn).unwrap();
    assert!(after["goals"]
        .as_array()
        .unwrap()
        .iter()
        .any(|g| g["status"] == "done"));
    let _ = std::fs::remove_file(&path);
}
EOF

cd "$WORK"
cargo test --color never
