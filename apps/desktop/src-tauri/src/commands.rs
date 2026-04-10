use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::State;

use crate::models;

pub struct DbState(pub Mutex<Connection>);

#[tauri::command]
pub fn get_dashboard_stats(
    db: State<'_, DbState>,
) -> Result<models::DashboardStats, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_dashboard_stats(&conn).map_err(|e| e.to_string())
}

// ── Patients ─────────────────────────────────────────────

#[tauri::command]
pub fn list_patients(db: State<'_, DbState>) -> Result<Vec<models::Patient>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_all_patients(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_patient(
    db: State<'_, DbState>,
    patient: models::CreatePatient,
) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::insert_patient(&conn, &patient).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_patient(db: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::delete_patient(&conn, id).map_err(|e| e.to_string())
}

// ── Appointments ─────────────────────────────────────────

#[tauri::command]
pub fn list_appointments(
    db: State<'_, DbState>,
) -> Result<Vec<models::Appointment>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_all_appointments(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_appointment(
    db: State<'_, DbState>,
    appointment: models::CreateAppointment,
) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::insert_appointment(&conn, &appointment).map_err(|e| e.to_string())
}

// ── Bills ────────────────────────────────────────────────

#[tauri::command]
pub fn list_bills(db: State<'_, DbState>) -> Result<Vec<models::Bill>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_all_bills(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_bill(
    db: State<'_, DbState>,
    bill: models::CreateBill,
) -> Result<i64, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::insert_bill(&conn, &bill).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mark_bill_paid(db: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::mark_bill_paid(&conn, id).map_err(|e| e.to_string())
}

// ── Sync Commands ────────────────────────────────────────

#[tauri::command]
pub fn get_pending_sync_entries(
    db: State<'_, DbState>,
) -> Result<Vec<models::SyncQueueEntry>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_pending_sync_entries(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mark_sync_entries_synced(
    db: State<'_, DbState>,
    ids: Vec<i64>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::mark_sync_entries_synced(&conn, &ids).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mark_sync_entries_failed(
    db: State<'_, DbState>,
    ids: Vec<i64>,
    error: String,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::mark_sync_entries_failed(&conn, &ids, &error).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize)]
pub struct SyncQueueCounts {
    pub pending: i64,
    pub failed: i64,
}

#[tauri::command]
pub fn get_sync_queue_counts(
    db: State<'_, DbState>,
) -> Result<SyncQueueCounts, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let (pending, failed) = models::get_sync_queue_counts(&conn).map_err(|e| e.to_string())?;
    Ok(SyncQueueCounts { pending, failed })
}

#[tauri::command]
pub fn retry_failed_sync(db: State<'_, DbState>) -> Result<usize, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::retry_failed_entries(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_sync_meta(
    db: State<'_, DbState>,
    key: String,
) -> Result<Option<String>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_sync_meta(&conn, &key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_sync_meta(
    db: State<'_, DbState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::set_sync_meta(&conn, &key, &value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_entity_server_id(
    db: State<'_, DbState>,
    entity_type: String,
    local_id: i64,
    server_id: String,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::set_entity_server_id(&conn, &entity_type, local_id, &server_id)
        .map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize)]
pub struct ServerPatient {
    pub server_id: String,
    pub name: String,
    pub age: i64,
    pub gender: String,
    pub phone: String,
    pub address: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ServerAppointment {
    pub server_id: String,
    pub patient_server_id: String,
    pub doctor: String,
    pub datetime: String,
    pub status: String,
    pub notes: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ServerBill {
    pub server_id: String,
    pub patient_server_id: String,
    pub description: String,
    pub amount: f64,
    pub status: String,
    pub updated_at: String,
    pub created_at: String,
}

#[tauri::command]
pub fn apply_pulled_data(
    db: State<'_, DbState>,
    patients: Vec<ServerPatient>,
    appointments: Vec<ServerAppointment>,
    bills: Vec<ServerBill>,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;

    // Patients first (appointments/bills depend on them)
    for p in &patients {
        models::upsert_patient_from_server(
            &conn,
            &p.server_id,
            &p.name,
            p.age,
            &p.gender,
            &p.phone,
            &p.address,
            &p.updated_at,
            &p.created_at,
        )
        .map_err(|e| e.to_string())?;
    }

    for a in &appointments {
        models::upsert_appointment_from_server(
            &conn,
            &a.server_id,
            &a.patient_server_id,
            &a.doctor,
            &a.datetime,
            &a.status,
            &a.notes,
            &a.updated_at,
            &a.created_at,
        )
        .map_err(|e| e.to_string())?;
    }

    for b in &bills {
        models::upsert_bill_from_server(
            &conn,
            &b.server_id,
            &b.patient_server_id,
            &b.description,
            b.amount,
            &b.status,
            &b.updated_at,
            &b.created_at,
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

// ── Auth Commands ────────────────────────────────────────

#[tauri::command]
pub fn save_auth_session(
    db: State<'_, DbState>,
    session: models::AuthSession,
) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::save_auth_session(&conn, &session).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_auth_session(
    db: State<'_, DbState>,
) -> Result<Option<models::AuthSession>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_auth_session(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn clear_auth_session(db: State<'_, DbState>) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::clear_auth_session(&conn).map_err(|e| e.to_string())
}
