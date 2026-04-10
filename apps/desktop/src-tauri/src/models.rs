use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

// ── Patient ──────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Patient {
    pub id: i64,
    pub server_id: Option<String>,
    pub name: String,
    pub age: i64,
    pub gender: String,
    pub phone: String,
    pub address: String,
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

pub fn insert_patient(conn: &Connection, p: &CreatePatient) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO patients (name, age, gender, phone, address) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![p.name, p.age, p.gender, p.phone, p.address],
    )?;
    let id = conn.last_insert_rowid();

    // Enqueue for sync
    let payload = serde_json::json!({
        "name": p.name, "age": p.age, "gender": p.gender,
        "phone": p.phone, "address": p.address
    });
    enqueue_sync(conn, "patient", id, "create", &payload.to_string())?;

    Ok(id)
}

pub fn delete_patient(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    // Capture server_id before deleting (needed for sync payload)
    let server_id: Option<String> = conn
        .query_row("SELECT server_id FROM patients WHERE id = ?1", params![id], |r| r.get(0))
        .ok()
        .flatten();

    // Manual cascade — no ON DELETE CASCADE in schema
    conn.execute("DELETE FROM appointments WHERE patient_id = ?1", params![id])?;
    conn.execute("DELETE FROM bills WHERE patient_id = ?1", params![id])?;
    conn.execute("DELETE FROM patients WHERE id = ?1", params![id])?;

    if let Some(sid) = server_id {
        let payload = serde_json::json!({ "server_id": sid });
        enqueue_sync(conn, "patient", id, "delete", &payload.to_string())?;
    }

    Ok(())
}

pub fn get_all_patients(conn: &Connection) -> rusqlite::Result<Vec<Patient>> {
    let mut stmt = conn.prepare(
        "SELECT id, server_id, name, age, gender, phone, address, updated_at, created_at FROM patients ORDER BY id DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Patient {
            id: row.get(0)?,
            server_id: row.get(1)?,
            name: row.get(2)?,
            age: row.get(3)?,
            gender: row.get(4)?,
            phone: row.get(5)?,
            address: row.get(6)?,
            updated_at: row.get(7)?,
            created_at: row.get(8)?,
        })
    })?;
    rows.collect()
}

// ── Appointment ──────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Appointment {
    pub id: i64,
    pub server_id: Option<String>,
    pub patient_id: i64,
    pub patient_name: Option<String>,
    pub doctor: String,
    pub datetime: String,
    pub status: String,
    pub notes: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateAppointment {
    pub patient_id: i64,
    pub doctor: String,
    pub datetime: String,
    pub notes: String,
}

pub fn insert_appointment(conn: &Connection, a: &CreateAppointment) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO appointments (patient_id, doctor, datetime, notes) VALUES (?1, ?2, ?3, ?4)",
        params![a.patient_id, a.doctor, a.datetime, a.notes],
    )?;
    let id = conn.last_insert_rowid();

    // Look up patient's server_id so sync push can reference the Postgres UUID
    let patient_server_id: Option<String> = conn
        .query_row(
            "SELECT server_id FROM patients WHERE id = ?1",
            params![a.patient_id],
            |row| row.get(0),
        )
        .ok()
        .flatten();

    let payload = serde_json::json!({
        "patient_id": a.patient_id,
        "patient_server_id": patient_server_id,
        "doctor": a.doctor,
        "datetime": a.datetime,
        "notes": a.notes
    });
    enqueue_sync(conn, "appointment", id, "create", &payload.to_string())?;

    Ok(id)
}

pub fn get_all_appointments(conn: &Connection) -> rusqlite::Result<Vec<Appointment>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, a.server_id, a.patient_id, p.name, a.doctor, a.datetime, a.status, a.notes, a.updated_at, a.created_at
         FROM appointments a
         LEFT JOIN patients p ON p.id = a.patient_id
         ORDER BY a.datetime DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Appointment {
            id: row.get(0)?,
            server_id: row.get(1)?,
            patient_id: row.get(2)?,
            patient_name: row.get(3)?,
            doctor: row.get(4)?,
            datetime: row.get(5)?,
            status: row.get(6)?,
            notes: row.get(7)?,
            updated_at: row.get(8)?,
            created_at: row.get(9)?,
        })
    })?;
    rows.collect()
}

// ── Bill ─────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Bill {
    pub id: i64,
    pub server_id: Option<String>,
    pub patient_id: i64,
    pub patient_name: Option<String>,
    pub description: String,
    pub amount: f64,
    pub status: String,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateBill {
    pub patient_id: i64,
    pub description: String,
    pub amount: f64,
}

pub fn insert_bill(conn: &Connection, b: &CreateBill) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO bills (patient_id, description, amount) VALUES (?1, ?2, ?3)",
        params![b.patient_id, b.description, b.amount],
    )?;
    let id = conn.last_insert_rowid();

    // Look up patient's server_id so sync push can reference the Postgres UUID
    let patient_server_id: Option<String> = conn
        .query_row(
            "SELECT server_id FROM patients WHERE id = ?1",
            params![b.patient_id],
            |row| row.get(0),
        )
        .ok()
        .flatten();

    let payload = serde_json::json!({
        "patient_id": b.patient_id,
        "patient_server_id": patient_server_id,
        "description": b.description,
        "amount": b.amount
    });
    enqueue_sync(conn, "bill", id, "create", &payload.to_string())?;

    Ok(id)
}

pub fn get_all_bills(conn: &Connection) -> rusqlite::Result<Vec<Bill>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.server_id, b.patient_id, p.name, b.description, b.amount, b.status, b.updated_at, b.created_at
         FROM bills b
         LEFT JOIN patients p ON p.id = b.patient_id
         ORDER BY b.id DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Bill {
            id: row.get(0)?,
            server_id: row.get(1)?,
            patient_id: row.get(2)?,
            patient_name: row.get(3)?,
            description: row.get(4)?,
            amount: row.get(5)?,
            status: row.get(6)?,
            updated_at: row.get(7)?,
            created_at: row.get(8)?,
        })
    })?;
    rows.collect()
}

pub fn mark_bill_paid(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    conn.execute(
        "UPDATE bills SET status = 'Paid', updated_at = datetime('now','localtime') WHERE id = ?1",
        params![id],
    )?;

    let (server_id, updated_at): (Option<String>, String) = conn.query_row(
        "SELECT server_id, updated_at FROM bills WHERE id = ?1",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;

    let payload = serde_json::json!({
        "status": "Paid",
        "server_id": server_id,
        "updated_at": updated_at
    });
    enqueue_sync(conn, "bill", id, "update", &payload.to_string())?;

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
        conn.query_row("SELECT COUNT(*) FROM patients", [], |r| r.get(0))?;

    let todays_appointments: i64 = conn.query_row(
        "SELECT COUNT(*) FROM appointments WHERE date(datetime) = date('now','localtime')",
        [],
        |r| r.get(0),
    )?;

    let pending_bills: i64 = conn.query_row(
        "SELECT COUNT(*) FROM bills WHERE status = 'Pending'",
        [],
        |r| r.get(0),
    )?;

    let monthly_revenue: f64 = conn.query_row(
        "SELECT COALESCE(SUM(amount), 0.0) FROM bills WHERE status = 'Paid' AND created_at >= date('now','start of month','localtime')",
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
    pub idempotency_key: String,
    pub entity_type: String,
    pub entity_id: i64,
    pub operation: String,
    pub payload: String,
    pub status: String,
    pub retry_count: i64,
    pub error_message: Option<String>,
    pub created_at: String,
}

fn enqueue_sync(
    conn: &Connection,
    entity_type: &str,
    entity_id: i64,
    operation: &str,
    payload: &str,
) -> rusqlite::Result<()> {
    let key = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sync_queue (idempotency_key, entity_type, entity_id, operation, payload) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![key, entity_type, entity_id, operation, payload],
    )?;
    Ok(())
}

pub fn get_pending_sync_entries(conn: &Connection) -> rusqlite::Result<Vec<SyncQueueEntry>> {
    let mut stmt = conn.prepare(
        "SELECT id, idempotency_key, entity_type, entity_id, operation, payload, status, retry_count, error_message, created_at
         FROM sync_queue WHERE status = 'pending' ORDER BY id ASC",
    )?;
    let mut entries: Vec<SyncQueueEntry> = Vec::new();
    let rows = stmt.query_map([], |row| {
        Ok(SyncQueueEntry {
            id: row.get(0)?,
            idempotency_key: row.get(1)?,
            entity_type: row.get(2)?,
            entity_id: row.get(3)?,
            operation: row.get(4)?,
            payload: row.get(5)?,
            status: row.get(6)?,
            retry_count: row.get(7)?,
            error_message: row.get(8)?,
            created_at: row.get(9)?,
        })
    })?;
    for row in rows {
        entries.push(row?);
    }

    // Re-resolve patient_server_id for appointment/bill creates in case the
    // patient was synced after this entry was enqueued.
    for entry in &mut entries {
        if (entry.entity_type == "appointment" || entry.entity_type == "bill")
            && entry.operation == "create"
        {
            if let Ok(mut payload) =
                serde_json::from_str::<serde_json::Value>(&entry.payload)
            {
                if payload.get("patient_server_id").map_or(true, |v| v.is_null()) {
                    if let Some(patient_id) = payload.get("patient_id").and_then(|v| v.as_i64()) {
                        let server_id: Option<String> = conn
                            .query_row(
                                "SELECT server_id FROM patients WHERE id = ?1",
                                params![patient_id],
                                |r| r.get(0),
                            )
                            .ok()
                            .flatten();
                        if let Some(sid) = server_id {
                            payload["patient_server_id"] =
                                serde_json::Value::String(sid);
                            entry.payload = payload.to_string();
                        }
                    }
                }
            }
        }

        // Re-resolve server_id for updates/deletes in case the entity was synced
        // after this queue entry was enqueued (e.g. markBillPaid before first push).
        if entry.operation == "update" || entry.operation == "delete" {
            if let Ok(mut payload) =
                serde_json::from_str::<serde_json::Value>(&entry.payload)
            {
                if payload.get("server_id").map_or(true, |v| v.is_null()) {
                    let table = match entry.entity_type.as_str() {
                        "patient" => "patients",
                        "appointment" => "appointments",
                        "bill" => "bills",
                        _ => continue,
                    };
                    let server_id: Option<String> = conn
                        .query_row(
                            &format!("SELECT server_id FROM {} WHERE id = ?1", table),
                            params![entry.entity_id],
                            |r| r.get(0),
                        )
                        .ok()
                        .flatten();
                    if let Some(sid) = server_id {
                        payload["server_id"] = serde_json::Value::String(sid);
                        entry.payload = payload.to_string();
                    }
                }
            }
        }
    }

    Ok(entries)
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

// ── Upsert by server_id (for pull) ──────────────────────

pub fn upsert_patient_from_server(
    conn: &Connection,
    server_id: &str,
    name: &str,
    age: i64,
    gender: &str,
    phone: &str,
    address: &str,
    updated_at: &str,
    created_at: &str,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO patients (server_id, name, age, gender, phone, address, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(server_id) DO UPDATE SET
           name = excluded.name, age = excluded.age, gender = excluded.gender,
           phone = excluded.phone, address = excluded.address, updated_at = excluded.updated_at
         WHERE excluded.updated_at > patients.updated_at",
        params![server_id, name, age, gender, phone, address, updated_at, created_at],
    )?;
    Ok(())
}

pub fn upsert_appointment_from_server(
    conn: &Connection,
    server_id: &str,
    patient_server_id: &str,
    doctor: &str,
    datetime: &str,
    status: &str,
    notes: &str,
    updated_at: &str,
    created_at: &str,
) -> rusqlite::Result<()> {
    // Resolve patient local id from server_id
    let patient_id: i64 = conn.query_row(
        "SELECT id FROM patients WHERE server_id = ?1",
        params![patient_server_id],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO appointments (server_id, patient_id, doctor, datetime, status, notes, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(server_id) DO UPDATE SET
           patient_id = excluded.patient_id, doctor = excluded.doctor, datetime = excluded.datetime,
           status = excluded.status, notes = excluded.notes, updated_at = excluded.updated_at
         WHERE excluded.updated_at > appointments.updated_at",
        params![server_id, patient_id, doctor, datetime, status, notes, updated_at, created_at],
    )?;
    Ok(())
}

pub fn upsert_bill_from_server(
    conn: &Connection,
    server_id: &str,
    patient_server_id: &str,
    description: &str,
    amount: f64,
    status: &str,
    updated_at: &str,
    created_at: &str,
) -> rusqlite::Result<()> {
    let patient_id: i64 = conn.query_row(
        "SELECT id FROM patients WHERE server_id = ?1",
        params![patient_server_id],
        |r| r.get(0),
    )?;
    conn.execute(
        "INSERT INTO bills (server_id, patient_id, description, amount, status, updated_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(server_id) DO UPDATE SET
           patient_id = excluded.patient_id, description = excluded.description,
           amount = excluded.amount, status = excluded.status, updated_at = excluded.updated_at
         WHERE excluded.updated_at > bills.updated_at",
        params![server_id, patient_id, description, amount, status, updated_at, created_at],
    )?;
    Ok(())
}

/// Update the server_id on a local entity after a successful push
pub fn set_entity_server_id(
    conn: &Connection,
    entity_type: &str,
    local_id: i64,
    server_id: &str,
) -> rusqlite::Result<()> {
    let table = match entity_type {
        "patient" => "patients",
        "appointment" => "appointments",
        "bill" => "bills",
        _ => return Ok(()),
    };
    conn.execute(
        &format!("UPDATE {} SET server_id = ?1 WHERE id = ?2", table),
        params![server_id, local_id],
    )?;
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
