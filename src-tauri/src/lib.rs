mod auth;
mod commands;
mod db;
mod divingfish;
mod domain;
mod import_export;
mod providers;

use commands::DbState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .expect("无法获取 Windows 本地应用数据目录");
            let db_path = std::env::var("MAIMAILAB_DB_PATH")
                .ok()
                .filter(|p| !p.trim().is_empty())
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| data_dir.join("maimailab").join("maimailab.db"));
            let connection = db::open_database(&db_path)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            app.manage(DbState(std::sync::Mutex::new(connection)));
            app.manage(divingfish::DivingFishState::new(&db_path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::get_bundle,
            commands::import_records,
            commands::add_goal,
            commands::update_goal,
            commands::reorder_goals,
            commands::delete_score,
            commands::set_chart_group,
            commands::update_settings,
            commands::clear_demo,
            commands::export_bundle,
            commands::restore_json,
            commands::import_catalog_data,
            commands::save_export_text,
            commands::save_export_base64,
            commands::refresh_lxns_catalog,
            commands::switch_profile,
            commands::create_profile,
            commands::record_attempt,
            commands::attempt_judgment_summary,
            commands::import_aliases_data,
            commands::refresh_lxns_aliases,
            commands::sync_lxns_scores,
            divingfish::divingfish_oauth_status,
            divingfish::divingfish_connect_and_sync,
            divingfish::divingfish_sync_now,
            divingfish::divingfish_cancel_oauth,
            divingfish::divingfish_disconnect,
        ])
        .run(tauri::generate_context!())
        .expect("启动 MaimaiLab 失败");
}
