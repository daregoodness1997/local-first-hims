/**
 * Browser-side SQLite database using sql.js (WASM).
 * Mirrors every Tauri command so the app can be fully offline-first
 * even when running in a plain browser (no Rust backend).
 *
 * Data is persisted to IndexedDB so it survives page reloads.
 */

import initSqlJs, { type Database, type SqlValue } from "sql.js";
import type {
  Patient,
  CreatePatient,
  Appointment,
  Bill,
  DashboardStats,
  SyncQueueEntry,
  UserRole,
  AuthSession,
} from "@hims/shared";

// ── Singleton DB ─────────────────────────────────────────

const IDB_NAME = "hims_sqljs";
const IDB_STORE = "db";
const IDB_KEY = "main";

let dbPromise: Promise<Database> | null = null;

/** Get (or create) the singleton sql.js Database. */
export function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = initDatabase();
  }
  return dbPromise;
}

async function initDatabase(): Promise<Database> {
  const SQL = await initSqlJs({
    locateFile: () => "/sql-wasm.wasm",
  });

  // Try to restore from IndexedDB
  const saved = await idbLoad();
  const db = saved ? new SQL.Database(saved) : new SQL.Database();

  db.run("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  return db;
}

function runMigrations(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS patients (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id   TEXT    UNIQUE,
      name        TEXT    NOT NULL,
      age         INTEGER NOT NULL,
      gender      TEXT    NOT NULL,
      phone       TEXT    NOT NULL DEFAULT '',
      address     TEXT    NOT NULL DEFAULT '',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id   TEXT    UNIQUE,
      patient_id  INTEGER NOT NULL REFERENCES patients(id),
      doctor      TEXT    NOT NULL,
      datetime    TEXT    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'Scheduled',
      notes       TEXT    NOT NULL DEFAULT '',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS bills (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id   TEXT    UNIQUE,
      patient_id  INTEGER NOT NULL REFERENCES patients(id),
      description TEXT    NOT NULL,
      amount      REAL    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'Pending',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS sync_queue (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT    NOT NULL UNIQUE,
      entity_type     TEXT    NOT NULL,
      entity_id       INTEGER NOT NULL,
      operation       TEXT    NOT NULL,
      payload         TEXT    NOT NULL DEFAULT '{}',
      status          TEXT    NOT NULL DEFAULT 'pending',
      retry_count     INTEGER NOT NULL DEFAULT 0,
      error_message   TEXT,
      created_at      TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS sync_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_session (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      token      TEXT    NOT NULL,
      user_id    TEXT    NOT NULL,
      username   TEXT    NOT NULL,
      full_name  TEXT    NOT NULL,
      role       TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);

  // Migrate existing sync_queue tables that lack idempotency_key
  try {
    db.run("SELECT idempotency_key FROM sync_queue LIMIT 1");
  } catch {
    db.run("ALTER TABLE sync_queue ADD COLUMN idempotency_key TEXT");
    db.run("UPDATE sync_queue SET idempotency_key = hex(randomblob(16)) WHERE idempotency_key IS NULL");
    db.run("CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_queue_idempotency ON sync_queue(idempotency_key)");
  }
}

/** Persist current DB state to IndexedDB. Call after every write. */
async function persist(db: Database): Promise<void> {
  const data = db.export();
  await idbSave(data);
}

// ── IndexedDB helpers ────────────────────────────────────

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSave(data: Uint8Array): Promise<void> {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(data, IDB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbLoad(): Promise<Uint8Array | null> {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

// ── Helper to run a query and map rows to objects ────────

function queryAll<T>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results: T[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    results.push(row as T);
  }
  stmt.free();
  return results;
}

function queryOne<T>(db: Database, sql: string, params: SqlValue[] = []): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows[0] ?? null;
}

function execGetLastId(db: Database, sql: string, params: SqlValue[] = []): number {
  db.run(sql, params);
  const row = queryOne<{ id: number }>(db, "SELECT last_insert_rowid() as id");
  return row!.id;
}

function enqueueSync(db: Database, entityType: string, entityId: number, operation: string, payload: string): void {
  const key = crypto.randomUUID();
  db.run(
    "INSERT INTO sync_queue (idempotency_key, entity_type, entity_id, operation, payload) VALUES (?, ?, ?, ?, ?)",
    [key, entityType, entityId, operation, payload],
  );
}

function now(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

// ── Dashboard ────────────────────────────────────────────

export async function getDashboardStats(): Promise<DashboardStats> {
  const db = await getDb();
  const total_patients = queryOne<{ c: number }>(db, "SELECT COUNT(*) as c FROM patients")!.c;
  const todays_appointments = queryOne<{ c: number }>(
    db,
    "SELECT COUNT(*) as c FROM appointments WHERE date(datetime) = date('now','localtime')",
  )!.c;
  const pending_bills = queryOne<{ c: number }>(
    db,
    "SELECT COUNT(*) as c FROM bills WHERE status = 'Pending'",
  )!.c;
  const rev = queryOne<{ r: number }>(
    db,
    "SELECT COALESCE(SUM(amount), 0.0) as r FROM bills WHERE status = 'Paid' AND created_at >= date('now','start of month','localtime')",
  )!;
  return {
    total_patients,
    todays_appointments,
    pending_bills,
    monthly_revenue: rev.r,
  };
}

// ── Patients ─────────────────────────────────────────────

export async function listPatients(): Promise<Patient[]> {
  const db = await getDb();
  return queryAll<Patient>(
    db,
    "SELECT id, server_id, name, age, gender, phone, address, updated_at, created_at FROM patients ORDER BY id DESC",
  );
}

export async function createPatient(p: CreatePatient): Promise<number> {
  const db = await getDb();
  const id = execGetLastId(
    db,
    "INSERT INTO patients (name, age, gender, phone, address) VALUES (?, ?, ?, ?, ?)",
    [p.name, p.age, p.gender, p.phone, p.address],
  );
  const payload = JSON.stringify({ name: p.name, age: p.age, gender: p.gender, phone: p.phone, address: p.address });
  enqueueSync(db, "patient", id, "create", payload);
  await persist(db);
  return id;
}

export async function deletePatient(id: number): Promise<void> {
  const db = await getDb();
  const patient = queryOne<{ server_id: string | null }>(db, "SELECT server_id FROM patients WHERE id = ?", [id]);

  // Manual cascade — no ON DELETE CASCADE in schema
  db.run("DELETE FROM appointments WHERE patient_id = ?", [id]);
  db.run("DELETE FROM bills WHERE patient_id = ?", [id]);
  db.run("DELETE FROM patients WHERE id = ?", [id]);

  if (patient?.server_id) {
    const payload = JSON.stringify({ server_id: patient.server_id });
    enqueueSync(db, "patient", id, "delete", payload);
  }

  await persist(db);
}

// ── Appointments ─────────────────────────────────────────

export async function listAppointments(): Promise<Appointment[]> {
  const db = await getDb();
  return queryAll<Appointment>(
    db,
    `SELECT a.id, a.server_id, a.patient_id, p.name as patient_name,
            a.doctor, a.datetime, a.status, a.notes, a.updated_at, a.created_at
     FROM appointments a
     LEFT JOIN patients p ON p.id = a.patient_id
     ORDER BY a.datetime DESC`,
  );
}

export async function createAppointment(a: { patient_id: number; doctor: string; datetime: string; notes: string }): Promise<number> {
  const db = await getDb();
  const id = execGetLastId(
    db,
    "INSERT INTO appointments (patient_id, doctor, datetime, notes) VALUES (?, ?, ?, ?)",
    [a.patient_id, a.doctor, a.datetime, a.notes],
  );
  // Look up patient's server_id so sync push can reference the Postgres UUID
  const patient = queryOne<{ server_id: string | null }>(db, "SELECT server_id FROM patients WHERE id = ?", [a.patient_id]);
  const payload = JSON.stringify({
    patient_id: a.patient_id,
    patient_server_id: patient?.server_id ?? null,
    doctor: a.doctor,
    datetime: a.datetime,
    notes: a.notes,
  });
  enqueueSync(db, "appointment", id, "create", payload);
  await persist(db);
  return id;
}

// ── Bills ────────────────────────────────────────────────

export async function listBills(): Promise<Bill[]> {
  const db = await getDb();
  return queryAll<Bill>(
    db,
    `SELECT b.id, b.server_id, b.patient_id, p.name as patient_name,
            b.description, b.amount, b.status, b.updated_at, b.created_at
     FROM bills b
     LEFT JOIN patients p ON p.id = b.patient_id
     ORDER BY b.id DESC`,
  );
}

export async function createBill(b: { patient_id: number; description: string; amount: number }): Promise<number> {
  const db = await getDb();
  const id = execGetLastId(
    db,
    "INSERT INTO bills (patient_id, description, amount) VALUES (?, ?, ?)",
    [b.patient_id, b.description, b.amount],
  );
  // Look up patient's server_id so sync push can reference the Postgres UUID
  const patient = queryOne<{ server_id: string | null }>(db, "SELECT server_id FROM patients WHERE id = ?", [b.patient_id]);
  const payload = JSON.stringify({
    patient_id: b.patient_id,
    patient_server_id: patient?.server_id ?? null,
    description: b.description,
    amount: b.amount,
  });
  enqueueSync(db, "bill", id, "create", payload);
  await persist(db);
  return id;
}

export async function markBillPaid(id: number): Promise<void> {
  const db = await getDb();
  db.run("UPDATE bills SET status = 'Paid', updated_at = ? WHERE id = ?", [now(), id]);
  const bill = queryOne<{ server_id: string | null; updated_at: string }>(db, "SELECT server_id, updated_at FROM bills WHERE id = ?", [id]);
  const payload = JSON.stringify({ status: "Paid", server_id: bill?.server_id ?? null, updated_at: bill?.updated_at ?? null });
  enqueueSync(db, "bill", id, "update", payload);
  await persist(db);
}

// ── Sync Queue ───────────────────────────────────────────

export async function getPendingSyncEntries(): Promise<SyncQueueEntry[]> {
  const db = await getDb();
  const entries = queryAll<SyncQueueEntry>(
    db,
    `SELECT id, idempotency_key, entity_type, entity_id, operation, payload, status, retry_count, error_message, created_at
     FROM sync_queue WHERE status = 'pending' ORDER BY id ASC`,
  );

  // Re-resolve patient_server_id for appointment/bill creates in case the
  // patient was synced after this entry was enqueued.
  for (const entry of entries) {
    if ((entry.entity_type === "appointment" || entry.entity_type === "bill") && entry.operation === "create") {
      const payload = JSON.parse(entry.payload);
      if (!payload.patient_server_id && payload.patient_id != null) {
        const patient = queryOne<{ server_id: string | null }>(db, "SELECT server_id FROM patients WHERE id = ?", [payload.patient_id]);
        if (patient?.server_id) {
          payload.patient_server_id = patient.server_id;
          entry.payload = JSON.stringify(payload);
        }
      }
    }

    // Re-resolve server_id for updates/deletes in case the entity was synced
    // after this queue entry was enqueued (e.g. markBillPaid before first push).
    if (entry.operation === "update" || entry.operation === "delete") {
      const payload = JSON.parse(entry.payload);
      if (!payload.server_id) {
        const table = entry.entity_type === "patient" ? "patients" : entry.entity_type === "appointment" ? "appointments" : "bills";
        const row = queryOne<{ server_id: string | null }>(db, `SELECT server_id FROM ${table} WHERE id = ?`, [entry.entity_id]);
        if (row?.server_id) {
          payload.server_id = row.server_id;
          entry.payload = JSON.stringify(payload);
        }
      }
    }
  }

  return entries;
}

export async function markSyncEntriesSynced(ids: number[]): Promise<void> {
  const db = await getDb();
  for (const id of ids) {
    db.run("UPDATE sync_queue SET status = 'synced' WHERE id = ?", [id]);
  }
  await persist(db);
}

export async function markSyncEntriesFailed(ids: number[], error: string): Promise<void> {
  const db = await getDb();
  for (const id of ids) {
    db.run(
      "UPDATE sync_queue SET status = 'failed', retry_count = retry_count + 1, error_message = ? WHERE id = ?",
      [error, id],
    );
  }
  await persist(db);
}

export async function getSyncQueueCounts(): Promise<{ pending: number; failed: number }> {
  const db = await getDb();
  const pending = queryOne<{ c: number }>(db, "SELECT COUNT(*) as c FROM sync_queue WHERE status = 'pending'")!.c;
  const failed = queryOne<{ c: number }>(db, "SELECT COUNT(*) as c FROM sync_queue WHERE status = 'failed'")!.c;
  return { pending, failed };
}

export async function retryFailedSync(): Promise<number> {
  const db = await getDb();
  db.run("UPDATE sync_queue SET status = 'pending', error_message = NULL WHERE status = 'failed'");
  const changes = db.getRowsModified();
  await persist(db);
  return changes;
}

// ── Sync Meta ────────────────────────────────────────────

export async function getSyncMeta(key: string): Promise<string | null> {
  const db = await getDb();
  const row = queryOne<{ value: string }>(db, "SELECT value FROM sync_meta WHERE key = ?", [key]);
  return row?.value ?? null;
}

export async function setSyncMeta(key: string, value: string): Promise<void> {
  const db = await getDb();
  db.run("INSERT INTO sync_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?", [key, value, value]);
  await persist(db);
}

export async function setEntityServerId(entityType: string, localId: number, serverId: string): Promise<void> {
  const db = await getDb();
  const table = entityType === "patient" ? "patients" : entityType === "appointment" ? "appointments" : entityType === "bill" ? "bills" : null;
  if (!table) return;
  db.run(`UPDATE ${table} SET server_id = ? WHERE id = ?`, [serverId, localId]);
  await persist(db);
}

// ── Upsert from server (pull) ────────────────────────────

export async function applyPulledData(data: {
  patients: { server_id: string; name: string; age: number; gender: string; phone: string; address: string; updated_at: string; created_at: string }[];
  appointments: { server_id: string; patient_server_id: string; doctor: string; datetime: string; status: string; notes: string; updated_at: string; created_at: string }[];
  bills: { server_id: string; patient_server_id: string; description: string; amount: number; status: string; updated_at: string; created_at: string }[];
}): Promise<void> {
  const db = await getDb();

  for (const p of data.patients) {
    // Check if we already have a local row with this server_id
    const existing = queryOne<{ id: number }>(db, "SELECT id FROM patients WHERE server_id = ?", [p.server_id]);
    if (existing) {
      db.run(
        `UPDATE patients SET name = ?, age = ?, gender = ?, phone = ?, address = ?, updated_at = ?
         WHERE server_id = ?`,
        [p.name, p.age, p.gender, p.phone, p.address, p.updated_at, p.server_id],
      );
    } else {
      db.run(
        `INSERT INTO patients (server_id, name, age, gender, phone, address, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [p.server_id, p.name, p.age, p.gender, p.phone, p.address, p.updated_at, p.created_at],
      );
    }
  }

  for (const a of data.appointments) {
    const pat = queryOne<{ id: number }>(db, "SELECT id FROM patients WHERE server_id = ?", [a.patient_server_id]);
    if (!pat) continue;
    const existing = queryOne<{ id: number }>(db, "SELECT id FROM appointments WHERE server_id = ?", [a.server_id]);
    if (existing) {
      db.run(
        `UPDATE appointments SET patient_id = ?, doctor = ?, datetime = ?, status = ?, notes = ?, updated_at = ?
         WHERE server_id = ?`,
        [pat.id, a.doctor, a.datetime, a.status, a.notes, a.updated_at, a.server_id],
      );
    } else {
      db.run(
        `INSERT INTO appointments (server_id, patient_id, doctor, datetime, status, notes, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [a.server_id, pat.id, a.doctor, a.datetime, a.status, a.notes, a.updated_at, a.created_at],
      );
    }
  }

  for (const b of data.bills) {
    const pat = queryOne<{ id: number }>(db, "SELECT id FROM patients WHERE server_id = ?", [b.patient_server_id]);
    if (!pat) continue;
    const existing = queryOne<{ id: number }>(db, "SELECT id FROM bills WHERE server_id = ?", [b.server_id]);
    if (existing) {
      db.run(
        `UPDATE bills SET patient_id = ?, description = ?, amount = ?, status = ?, updated_at = ?
         WHERE server_id = ?`,
        [pat.id, b.description, b.amount, b.status, b.updated_at, b.server_id],
      );
    } else {
      db.run(
        `INSERT INTO bills (server_id, patient_id, description, amount, status, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [b.server_id, pat.id, b.description, b.amount, b.status, b.updated_at, b.created_at],
      );
    }
  }

  await persist(db);
}

// ── Auth Session ─────────────────────────────────────────

export async function saveAuthSession(session: AuthSession): Promise<void> {
  const db = await getDb();
  db.run("DELETE FROM auth_session");
  db.run(
    "INSERT INTO auth_session (id, token, user_id, username, full_name, role) VALUES (1, ?, ?, ?, ?, ?)",
    [session.token, session.user.id, session.user.username, session.user.full_name, session.user.role],
  );
  await persist(db);
}

export async function getAuthSession(): Promise<AuthSession | null> {
  const db = await getDb();
  const row = queryOne<{ token: string; user_id: string; username: string; full_name: string; role: string }>(
    db,
    "SELECT token, user_id, username, full_name, role FROM auth_session WHERE id = 1",
  );
  if (!row) return null;
  return {
    token: row.token,
    user: {
      id: row.user_id,
      username: row.username,
      full_name: row.full_name,
      role: row.role as UserRole,
      active: true,
      created_at: "",
    },
  };
}

export async function clearAuthSession(): Promise<void> {
  const db = await getDb();
  db.run("DELETE FROM auth_session");
  await persist(db);
}
