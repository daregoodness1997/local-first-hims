mod commands;
mod db;
mod models;

use commands::DbState;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let db_path = db::get_db_path(app.handle());
            let conn = db::init_db(&db_path);
            app.manage(DbState(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_dashboard_stats,
            commands::list_patients,
            commands::create_patient,
            commands::delete_patient,
            commands::list_appointments,
            commands::create_appointment,
            commands::list_bills,
            commands::create_bill,
            commands::mark_bill_paid,
            commands::get_pending_sync_entries,
            commands::mark_sync_entries_synced,
            commands::mark_sync_entries_failed,
            commands::get_sync_queue_counts,
            commands::retry_failed_sync,
            commands::get_sync_meta,
            commands::set_sync_meta,
            commands::set_entity_server_id,
            commands::apply_pulled_data,
            commands::save_auth_session,
            commands::get_auth_session,
            commands::clear_auth_session,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
