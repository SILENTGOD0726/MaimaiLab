mod auth;
mod commands;
mod db;
mod domain;
mod import_export;
mod providers;

use commands::DbState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .expect("无法获取 Windows 本地应用数据目录");
            let db_path = data_dir.join("maimailab").join("maimailab.db");
            let connection = db::open_database(&db_path)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            app.manage(DbState(std::sync::Mutex::new(connection)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::get_bundle,
            commands::import_records,
            commands::add_goal,
            commands::update_goal,
            commands::delete_score,
            commands::update_settings,
            commands::clear_demo,
            commands::export_bundle,
            commands::restore_json,
            commands::refresh_lxns_catalog,
            commands::sync_lxns_scores,
        ])
        .run(tauri::generate_context!())
        .expect("启动 MaimaiLab 失败");
}
