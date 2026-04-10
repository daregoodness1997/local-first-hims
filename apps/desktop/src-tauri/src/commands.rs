use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::State;

use crate::models;

pub struct DbState(pub Mutex<rusqlite::Connection>);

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
) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::insert_patient(&conn, &patient).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_patient(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::delete_patient(&conn, &id).map_err(|e| e.to_string())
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
) -> Result<String, String> {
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
) -> Result<String, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::insert_bill(&conn, &bill).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mark_bill_paid(db: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::mark_bill_paid(&conn, &id).map_err(|e| e.to_string())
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
pub fn get_entity_state(
    db: State<'_, DbState>,
    entity_type: String,
    entity_id: String,
) -> Result<Option<serde_json::Value>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    models::get_entity_state(&conn, &entity_type, &entity_id).map_err(|e| e.to_string())
}

#[derive(Debug, Deserialize)]
pub struct ServerPatient {
    pub id: String,
    pub name: String,
    pub age: i64,
    pub gender: String,
    pub phone: String,
    pub address: String,
    pub is_deleted: bool,
    pub hlc_ts: i64,
    pub hlc_counter: i64,
    pub hlc_node: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ServerAppointment {
    pub id: String,
    pub patient_id: String,
    pub doctor: String,
    pub datetime: String,
    pub status: String,
    pub notes: String,
    pub is_deleted: bool,
    pub hlc_ts: i64,
    pub hlc_counter: i64,
    pub hlc_node: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ServerBill {
    pub id: String,
    pub patient_id: String,
    pub description: String,
    pub amount: f64,
    pub status: String,
    pub is_deleted: bool,
    pub hlc_ts: i64,
    pub hlc_counter: i64,
    pub hlc_node: String,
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
        models::crdt_upsert_patient(
            &conn, &p.id, &p.name, p.age, &p.gender, &p.phone, &p.address,
            p.is_deleted, p.hlc_ts, p.hlc_counter, &p.hlc_node,
            &p.updated_at, &p.created_at,
        ).map_err(|e| e.to_string())?;
    }

    for a in &appointments {
        models::crdt_upsert_appointment(
            &conn, &a.id, &a.patient_id, &a.doctor, &a.datetime, &a.status, &a.notes,
            a.is_deleted, a.hlc_ts, a.hlc_counter, &a.hlc_node,
            &a.updated_at, &a.created_at,
        ).map_err(|e| e.to_string())?;
    }

    for b in &bills {
        models::crdt_upsert_bill(
            &conn, &b.id, &b.patient_id, &b.description, b.amount, &b.status,
            b.is_deleted, b.hlc_ts, b.hlc_counter, &b.hlc_node,
            &b.updated_at, &b.created_at,
        ).map_err(|e| e.to_string())?;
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
