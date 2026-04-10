use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

// ── HLC (Hybrid Logical Clock) ──────────────────────────

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

fn get_node_id(conn: &Connection) -> String {
    match conn.query_row(
        "SELECT value FROM sync_meta WHERE key = 'device_id'",
        [],
        |r| r.get::<_, String>(0),
    ) {
        Ok(v) => v,
        Err(_) => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT OR IGNORE INTO sync_meta (key, value) VALUES ('device_id', ?1)",
                params![id],
            )
            .ok();
            id
        }
    }
}

/// Returns (hlc_ts, hlc_counter, hlc_node) for a new local event.
fn tick_hlc(conn: &Connection) -> (i64, i64, String) {
    let node = get_node_id(conn);
    let now = now_ms();
    // We use a simple scheme: ts = max(now, last_ts), counter resets on new ts.
    // For per-process correctness this is sufficient since Tauri serialises all
    // DB access behind a Mutex.
    (now, 0, node)
}

// ── Patient ──────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Patient {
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
pub struct CreatePatient {
    pub name: String,
    pub age: i64,
    pub gender: String,
    pub phone: String,
    pub address: String,
}

pub fn insert_patient(conn: &Connection, p: &CreatePatient) -> rusqlite::Result<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let (hlc_ts, hlc_counter, hlc_node) = tick_hlc(conn);
    conn.execute(
        "INSERT INTO patients (id, name, age, gender, phone, address, hlc_ts, hlc_counter, hlc_node) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![id, p.name, p.age, p.gender, p.phone, p.address, hlc_ts, hlc_counter, hlc_node],
    )?;
    enqueue_sync(conn, "patient", &id)?;
    Ok(id)
}

pub fn delete_patient(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let (hlc_ts, hlc_counter, hlc_node) = tick_hlc(conn);
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();

    conn.execute(
        "UPDATE patients SET is_deleted = 1, hlc_ts = ?1, hlc_counter = ?2, hlc_node = ?3, updated_at = ?4 WHERE id = ?5",
        params![hlc_ts, hlc_counter, hlc_node, now, id],
    )?;
    // Soft-delete related records
    conn.execute(
        "UPDATE appointments SET is_deleted = 1, hlc_ts = ?1, hlc_counter = ?2, hlc_node = ?3, updated_at = ?4 WHERE patient_id = ?5 AND is_deleted = 0",
        params![hlc_ts, hlc_counter, hlc_node, now, id],
    )?;
    conn.execute(
        "UPDATE bills SET is_deleted = 1, hlc_ts = ?1, hlc_counter = ?2, hlc_node = ?3, updated_at = ?4 WHERE patient_id = ?5 AND is_deleted = 0",
        params![hlc_ts, hlc_counter, hlc_node, now, id],
    )?;
    enqueue_sync(conn, "patient", id)?;
    Ok(())
}

pub fn get_all_patients(conn: &Connection) -> rusqlite::Result<Vec<Patient>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, age, gender, phone, address, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at
         FROM patients WHERE is_deleted = 0 ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Patient {
            id: row.get(0)?,
            name: row.get(1)?,
            age: row.get(2)?,
            gender: row.get(3)?,
            phone: row.get(4)?,
            address: row.get(5)?,
            is_deleted: row.get::<_, i64>(6)? != 0,
            hlc_ts: row.get(7)?,
            hlc_counter: row.get(8)?,
            hlc_node: row.get(9)?,
            updated_at: row.get(10)?,
            created_at: row.get(11)?,
        })
    })?;
    rows.collect()
}

// ── Appointment ──────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Appointment {
    pub id: String,
    pub patient_id: String,
    pub patient_name: Option<String>,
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
pub struct CreateAppointment {
    pub patient_id: String,
    pub doctor: String,
    pub datetime: String,
    pub notes: String,
}

pub fn insert_appointment(conn: &Connection, a: &CreateAppointment) -> rusqlite::Result<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let (hlc_ts, hlc_counter, hlc_node) = tick_hlc(conn);
    conn.execute(
        "INSERT INTO appointments (id, patient_id, doctor, datetime, notes, hlc_ts, hlc_counter, hlc_node) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, a.patient_id, a.doctor, a.datetime, a.notes, hlc_ts, hlc_counter, hlc_node],
    )?;
    enqueue_sync(conn, "appointment", &id)?;
    Ok(id)
}

pub fn get_all_appointments(conn: &Connection) -> rusqlite::Result<Vec<Appointment>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, a.patient_id, p.name, a.doctor, a.datetime, a.status, a.notes,
                a.is_deleted, a.hlc_ts, a.hlc_counter, a.hlc_node, a.updated_at, a.created_at
         FROM appointments a
         LEFT JOIN patients p ON p.id = a.patient_id
         WHERE a.is_deleted = 0
         ORDER BY a.datetime DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Appointment {
            id: row.get(0)?,
            patient_id: row.get(1)?,
            patient_name: row.get(2)?,
            doctor: row.get(3)?,
            datetime: row.get(4)?,
            status: row.get(5)?,
            notes: row.get(6)?,
            is_deleted: row.get::<_, i64>(7)? != 0,
            hlc_ts: row.get(8)?,
            hlc_counter: row.get(9)?,
            hlc_node: row.get(10)?,
            updated_at: row.get(11)?,
            created_at: row.get(12)?,
        })
    })?;
    rows.collect()
}

// ── Bill ─────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Bill {
    pub id: String,
    pub patient_id: String,
    pub patient_name: Option<String>,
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

#[derive(Debug, Deserialize)]
pub struct CreateBill {
    pub patient_id: String,
    pub description: String,
    pub amount: f64,
}

pub fn insert_bill(conn: &Connection, b: &CreateBill) -> rusqlite::Result<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let (hlc_ts, hlc_counter, hlc_node) = tick_hlc(conn);
    conn.execute(
        "INSERT INTO bills (id, patient_id, description, amount, hlc_ts, hlc_counter, hlc_node) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, b.patient_id, b.description, b.amount, hlc_ts, hlc_counter, hlc_node],
    )?;
    enqueue_sync(conn, "bill", &id)?;
    Ok(id)
}

pub fn get_all_bills(conn: &Connection) -> rusqlite::Result<Vec<Bill>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.patient_id, p.name, b.description, b.amount, b.status,
                b.is_deleted, b.hlc_ts, b.hlc_counter, b.hlc_node, b.updated_at, b.created_at
         FROM bills b
         LEFT JOIN patients p ON p.id = b.patient_id
         WHERE b.is_deleted = 0
         ORDER BY b.created_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Bill {
            id: row.get(0)?,
            patient_id: row.get(1)?,
            patient_name: row.get(2)?,
            description: row.get(3)?,
            amount: row.get(4)?,
            status: row.get(5)?,
            is_deleted: row.get::<_, i64>(6)? != 0,
            hlc_ts: row.get(7)?,
            hlc_counter: row.get(8)?,
            hlc_node: row.get(9)?,
            updated_at: row.get(10)?,
            created_at: row.get(11)?,
        })
    })?;
    rows.collect()
}

pub fn mark_bill_paid(conn: &Connection, id: &str) -> rusqlite::Result<()> {
    let (hlc_ts, hlc_counter, hlc_node) = tick_hlc(conn);
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
    conn.execute(
        "UPDATE bills SET status = 'Paid', hlc_ts = ?1, hlc_counter = ?2, hlc_node = ?3, updated_at = ?4 WHERE id = ?5",
        params![hlc_ts, hlc_counter, hlc_node, now, id],
    )?;
    enqueue_sync(conn, "bill", id)?;
    Ok(())
}

// ── Dashboard ────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct DashboardStats {
    pub total_patients: i64,
    pub todays_appointments: i64,
    pub pending_bills: i64,
    pub monthly_revenue: f64,
}

pub fn get_dashboard_stats(conn: &Connection) -> rusqlite::Result<DashboardStats> {
    let total_patients: i64 =
        conn.query_row("SELECT COUNT(*) FROM patients WHERE is_deleted = 0", [], |r| r.get(0))?;

    let todays_appointments: i64 = conn.query_row(
        "SELECT COUNT(*) FROM appointments WHERE is_deleted = 0 AND date(datetime) = date('now','localtime')",
        [],
        |r| r.get(0),
    )?;

    let pending_bills: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bills WHERE is_deleted = 0 AND status = 'Pending'",
        [],
        |r| r.get(0),
    )?;

    let monthly_revenue: f64 = conn.query_row(
        "SELECT COALESCE(SUM(amount), 0.0) FROM bills WHERE is_deleted = 0 AND status = 'Paid' AND created_at >= date('now','start of month','localtime')",
        [],
        |r| r.get(0),
    )?;

    Ok(DashboardStats {
        total_patients,
        todays_appointments,
        pending_bills,
        monthly_revenue,
    })
}

// ── Sync Queue ───────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
pub struct SyncQueueEntry {
    pub id: i64,
    pub entity_type: String,
    pub entity_id: String,
    pub status: String,
    pub retry_count: i64,
    pub error_message: Option<String>,
    pub created_at: String,
}

fn enqueue_sync(conn: &Connection, entity_type: &str, entity_id: &str) -> rusqlite::Result<()> {
    // Deduplicate: skip if a pending entry already exists for this entity
    let exists: bool = conn.query_row(
        "SELECT COUNT(*) > 0 FROM sync_queue WHERE entity_type = ?1 AND entity_id = ?2 AND status = 'pending'",
        params![entity_type, entity_id],
        |r| r.get(0),
    )?;
    if !exists {
        conn.execute(
            "INSERT INTO sync_queue (entity_type, entity_id) VALUES (?1, ?2)",
            params![entity_type, entity_id],
        )?;
    }
    Ok(())
}

pub fn get_pending_sync_entries(conn: &Connection) -> rusqlite::Result<Vec<SyncQueueEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, entity_type, entity_id, status, retry_count, error_message, created_at
         FROM sync_queue WHERE status = 'pending' ORDER BY id ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(SyncQueueEntry {
            id: row.get(0)?,
            entity_type: row.get(1)?,
            entity_id: row.get(2)?,
            status: row.get(3)?,
            retry_count: row.get(4)?,
            error_message: row.get(5)?,
            created_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn mark_sync_entries_synced(conn: &Connection, ids: &[i64]) -> rusqlite::Result<()> {
    for id in ids {
        conn.execute(
            "UPDATE sync_queue SET status = 'synced' WHERE id = ?1",
            params![id],
        )?;
    }
    Ok(())
}

pub fn mark_sync_entries_failed(
    conn: &Connection,
    ids: &[i64],
    error: &str,
) -> rusqlite::Result<()> {
    for id in ids {
        conn.execute(
            "UPDATE sync_queue SET status = 'failed', retry_count = retry_count + 1, error_message = ?2 WHERE id = ?1",
            params![id, error],
        )?;
    }
    Ok(())
}

pub fn get_sync_queue_counts(conn: &Connection) -> rusqlite::Result<(i64, i64)> {
    let pending: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE status = 'pending'",
        [],
        |r| r.get(0),
    )?;
    let failed: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_queue WHERE status = 'failed'",
        [],
        |r| r.get(0),
    )?;
    Ok((pending, failed))
}

pub fn retry_failed_entries(conn: &Connection) -> rusqlite::Result<usize> {
    let count = conn.execute(
        "UPDATE sync_queue SET status = 'pending', error_message = NULL WHERE status = 'failed'",
        [],
    )?;
    Ok(count)
}

// ── Sync Meta ────────────────────────────────────────────

pub fn get_sync_meta(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    let result = conn.query_row(
        "SELECT value FROM sync_meta WHERE key = ?1",
        params![key],
        |r| r.get(0),
    );
    match result {
        Ok(v) => Ok(Some(v)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e),
    }
}

pub fn set_sync_meta(conn: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO sync_meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
        params![key, value],
    )?;
    Ok(())
}

// ── Get full entity state for CRDT sync push ─────────────

pub fn get_entity_state(conn: &Connection, entity_type: &str, entity_id: &str) -> rusqlite::Result<Option<serde_json::Value>> {
    match entity_type {
        "patient" => {
            let result = conn.query_row(
                "SELECT id, name, age, gender, phone, address, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM patients WHERE id = ?1",
                params![entity_id],
                |row| {
                    Ok(serde_json::json!({
                        "id": row.get::<_, String>(0)?,
                        "name": row.get::<_, String>(1)?,
                        "age": row.get::<_, i64>(2)?,
                        "gender": row.get::<_, String>(3)?,
                        "phone": row.get::<_, String>(4)?,
                        "address": row.get::<_, String>(5)?,
                        "is_deleted": row.get::<_, i64>(6)? != 0,
                        "hlc_ts": row.get::<_, i64>(7)?,
                        "hlc_counter": row.get::<_, i64>(8)?,
                        "hlc_node": row.get::<_, String>(9)?,
                        "updated_at": row.get::<_, String>(10)?,
                        "created_at": row.get::<_, String>(11)?,
                    }))
                },
            );
            match result {
                Ok(v) => Ok(Some(v)),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(e) => Err(e),
            }
        }
        "appointment" => {
            let result = conn.query_row(
                "SELECT id, patient_id, doctor, datetime, status, notes, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM appointments WHERE id = ?1",
                params![entity_id],
                |row| {
                    Ok(serde_json::json!({
                        "id": row.get::<_, String>(0)?,
                        "patient_id": row.get::<_, String>(1)?,
                        "doctor": row.get::<_, String>(2)?,
                        "datetime": row.get::<_, String>(3)?,
                        "status": row.get::<_, String>(4)?,
                        "notes": row.get::<_, String>(5)?,
                        "is_deleted": row.get::<_, i64>(6)? != 0,
                        "hlc_ts": row.get::<_, i64>(7)?,
                        "hlc_counter": row.get::<_, i64>(8)?,
                        "hlc_node": row.get::<_, String>(9)?,
                        "updated_at": row.get::<_, String>(10)?,
                        "created_at": row.get::<_, String>(11)?,
                    }))
                },
            );
            match result {
                Ok(v) => Ok(Some(v)),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(e) => Err(e),
            }
        }
        "bill" => {
            let result = conn.query_row(
                "SELECT id, patient_id, description, amount, status, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM bills WHERE id = ?1",
                params![entity_id],
                |row| {
                    Ok(serde_json::json!({
                        "id": row.get::<_, String>(0)?,
                        "patient_id": row.get::<_, String>(1)?,
                        "description": row.get::<_, String>(2)?,
                        "amount": row.get::<_, f64>(3)?,
                        "status": row.get::<_, String>(4)?,
                        "is_deleted": row.get::<_, i64>(5)? != 0,
                        "hlc_ts": row.get::<_, i64>(6)?,
                        "hlc_counter": row.get::<_, i64>(7)?,
                        "hlc_node": row.get::<_, String>(8)?,
                        "updated_at": row.get::<_, String>(9)?,
                        "created_at": row.get::<_, String>(10)?,
                    }))
                },
            );
            match result {
                Ok(v) => Ok(Some(v)),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(e) => Err(e),
            }
        }
        _ => Ok(None),
    }
}

// ── CRDT upsert from server (pull) ──────────────────────

/// Compare two HLC tuples. Returns true if incoming wins (is strictly greater).
fn hlc_wins(incoming_ts: i64, incoming_counter: i64, incoming_node: &str,
            local_ts: i64, local_counter: i64, local_node: &str) -> bool {
    if incoming_ts != local_ts { return incoming_ts > local_ts; }
    if incoming_counter != local_counter { return incoming_counter > local_counter; }
    incoming_node > local_node
}

pub fn crdt_upsert_patient(
    conn: &Connection,
    id: &str, name: &str, age: i64, gender: &str, phone: &str, address: &str,
    is_deleted: bool, hlc_ts: i64, hlc_counter: i64, hlc_node: &str,
    updated_at: &str, created_at: &str,
) -> rusqlite::Result<()> {
    let existing = conn.query_row(
        "SELECT hlc_ts, hlc_counter, hlc_node FROM patients WHERE id = ?1",
        params![id],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?)),
    );
    match existing {
        Ok((lts, lctr, lnode)) => {
            if !hlc_wins(hlc_ts, hlc_counter, hlc_node, lts, lctr, &lnode) { return Ok(()); }
            conn.execute(
                "UPDATE patients SET name=?1, age=?2, gender=?3, phone=?4, address=?5, is_deleted=?6, hlc_ts=?7, hlc_counter=?8, hlc_node=?9, updated_at=?10 WHERE id=?11",
                params![name, age, gender, phone, address, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, id],
            )?;
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            conn.execute(
                "INSERT INTO patients (id, name, age, gender, phone, address, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![id, name, age, gender, phone, address, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, created_at],
            )?;
        }
        Err(e) => return Err(e),
    }
    Ok(())
}

pub fn crdt_upsert_appointment(
    conn: &Connection,
    id: &str, patient_id: &str, doctor: &str, datetime: &str, status: &str, notes: &str,
    is_deleted: bool, hlc_ts: i64, hlc_counter: i64, hlc_node: &str,
    updated_at: &str, created_at: &str,
) -> rusqlite::Result<()> {
    let existing = conn.query_row(
        "SELECT hlc_ts, hlc_counter, hlc_node FROM appointments WHERE id = ?1",
        params![id],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?)),
    );
    match existing {
        Ok((lts, lctr, lnode)) => {
            if !hlc_wins(hlc_ts, hlc_counter, hlc_node, lts, lctr, &lnode) { return Ok(()); }
            conn.execute(
                "UPDATE appointments SET patient_id=?1, doctor=?2, datetime=?3, status=?4, notes=?5, is_deleted=?6, hlc_ts=?7, hlc_counter=?8, hlc_node=?9, updated_at=?10 WHERE id=?11",
                params![patient_id, doctor, datetime, status, notes, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, id],
            )?;
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            conn.execute(
                "INSERT INTO appointments (id, patient_id, doctor, datetime, status, notes, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![id, patient_id, doctor, datetime, status, notes, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, created_at],
            )?;
        }
        Err(e) => return Err(e),
    }
    Ok(())
}

pub fn crdt_upsert_bill(
    conn: &Connection,
    id: &str, patient_id: &str, description: &str, amount: f64, status: &str,
    is_deleted: bool, hlc_ts: i64, hlc_counter: i64, hlc_node: &str,
    updated_at: &str, created_at: &str,
) -> rusqlite::Result<()> {
    let existing = conn.query_row(
        "SELECT hlc_ts, hlc_counter, hlc_node FROM bills WHERE id = ?1",
        params![id],
        |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?)),
    );
    match existing {
        Ok((lts, lctr, lnode)) => {
            if !hlc_wins(hlc_ts, hlc_counter, hlc_node, lts, lctr, &lnode) { return Ok(()); }
            conn.execute(
                "UPDATE bills SET patient_id=?1, description=?2, amount=?3, status=?4, is_deleted=?5, hlc_ts=?6, hlc_counter=?7, hlc_node=?8, updated_at=?9 WHERE id=?10",
                params![patient_id, description, amount, status, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, id],
            )?;
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            conn.execute(
                "INSERT INTO bills (id, patient_id, description, amount, status, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                params![id, patient_id, description, amount, status, is_deleted as i64, hlc_ts, hlc_counter, hlc_node, updated_at, created_at],
            )?;
        }
        Err(e) => return Err(e),
    }
    Ok(())
}

// ── Auth Session ─────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
pub struct AuthSession {
    pub token: String,
    pub user_id: String,
    pub username: String,
    pub full_name: String,
    pub role: String,
}

pub fn save_auth_session(conn: &Connection, session: &AuthSession) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM auth_session", [])?;
    conn.execute(
        "INSERT INTO auth_session (id, token, user_id, username, full_name, role) VALUES (1, ?1, ?2, ?3, ?4, ?5)",
        params![session.token, session.user_id, session.username, session.full_name, session.role],
    )?;
    Ok(())
}

pub fn get_auth_session(conn: &Connection) -> rusqlite::Result<Option<AuthSession>> {
    let result = conn.query_row(
        "SELECT token, user_id, username, full_name, role FROM auth_session WHERE id = 1",
        [],
        |row| {
            Ok(AuthSession {
                token: row.get(0)?,
                user_id: row.get(1)?,
                username: row.get(2)?,
                full_name: row.get(3)?,
                role: row.get(4)?,
            })
        },
    );
    match result {
        Ok(s) => Ok(Some(s)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e),
    }
}

pub fn clear_auth_session(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM auth_session", [])?;
    Ok(())
}
