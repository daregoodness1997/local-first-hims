/**
 * Browser-side SQLite database using sql.js (WASM).
 * Mirrors every Tauri command so the app can be fully offline-first
 * even when running in a plain browser (no Rust backend).
 *
 * Uses UUID primary keys (matching the remote PostgreSQL IDs) and
 * Hybrid Logical Clock (HLC) timestamps for CRDT-based merging.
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
  HLC,
} from "@hims/shared";
import { hlcNow, hlcIncrement, hlcCompare } from "@hims/shared";

// ── Singleton DB ─────────────────────────────────────────

const IDB_NAME = "hims_sqljs";
const IDB_STORE = "db";
const IDB_KEY = "main";

let dbPromise: Promise<Database> | null = null;
let _localHlc: HLC = { ts: 0, counter: 0, node: "" };

function tickHlc(): HLC {
  _localHlc = hlcIncrement(_localHlc, _localHlc.node);
  return _localHlc;
}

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

  // Check if existing DB has the old INTEGER-PK schema. If so, drop all tables
  // and start fresh — the old numeric IDs are incompatible with UUID-based CRDT.
  const patientsInfo = db.exec("PRAGMA table_info(patients)");
  if (patientsInfo.length > 0) {
    const idCol = patientsInfo[0].values.find((row) => row[1] === "id");
    if (idCol && (idCol[2] as string).toUpperCase() === "INTEGER") {
      db.run("DROP TABLE IF EXISTS sync_queue");
      db.run("DROP TABLE IF EXISTS bills");
      db.run("DROP TABLE IF EXISTS appointments");
      db.run("DROP TABLE IF EXISTS patients");
      db.run("DROP TABLE IF EXISTS sync_meta");
      db.run("DROP TABLE IF EXISTS auth_session");
    }
  }

  runMigrations(db);

  // Initialise the local HLC node id
  let nodeId = queryOne<{ value: string }>(db, "SELECT value FROM sync_meta WHERE key = 'device_id'")?.value ?? null;
  if (!nodeId) {
    nodeId = crypto.randomUUID();
    db.run("INSERT INTO sync_meta (key, value) VALUES ('device_id', ?)", [nodeId]);
    await persist(db);
  }
  _localHlc = hlcNow(nodeId);

  return db;
}

function runMigrations(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS patients (
      id          TEXT PRIMARY KEY,
      name        TEXT    NOT NULL,
      age         INTEGER NOT NULL,
      gender      TEXT    NOT NULL,
      phone       TEXT    NOT NULL DEFAULT '',
      address     TEXT    NOT NULL DEFAULT '',
      is_deleted  INTEGER NOT NULL DEFAULT 0,
      hlc_ts      INTEGER NOT NULL DEFAULT 0,
      hlc_counter INTEGER NOT NULL DEFAULT 0,
      hlc_node    TEXT    NOT NULL DEFAULT '',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id          TEXT PRIMARY KEY,
      patient_id  TEXT    NOT NULL REFERENCES patients(id),
      doctor      TEXT    NOT NULL,
      datetime    TEXT    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'Scheduled',
      notes       TEXT    NOT NULL DEFAULT '',
      is_deleted  INTEGER NOT NULL DEFAULT 0,
      hlc_ts      INTEGER NOT NULL DEFAULT 0,
      hlc_counter INTEGER NOT NULL DEFAULT 0,
      hlc_node    TEXT    NOT NULL DEFAULT '',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS bills (
      id          TEXT PRIMARY KEY,
      patient_id  TEXT    NOT NULL REFERENCES patients(id),
      description TEXT    NOT NULL,
      amount      REAL    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'Pending',
      is_deleted  INTEGER NOT NULL DEFAULT 0,
      hlc_ts      INTEGER NOT NULL DEFAULT 0,
      hlc_counter INTEGER NOT NULL DEFAULT 0,
      hlc_node    TEXT    NOT NULL DEFAULT '',
      updated_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS sync_queue (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT    NOT NULL,
      entity_id   TEXT    NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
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

  // Migrate existing tables that were created before CRDT columns were added.
  const crdtMigrations = [
    { table: "patients", columns: ["is_deleted INTEGER NOT NULL DEFAULT 0", "hlc_ts INTEGER NOT NULL DEFAULT 0", "hlc_counter INTEGER NOT NULL DEFAULT 0", "hlc_node TEXT NOT NULL DEFAULT ''"] },
    { table: "appointments", columns: ["is_deleted INTEGER NOT NULL DEFAULT 0", "hlc_ts INTEGER NOT NULL DEFAULT 0", "hlc_counter INTEGER NOT NULL DEFAULT 0", "hlc_node TEXT NOT NULL DEFAULT ''"] },
    { table: "bills", columns: ["is_deleted INTEGER NOT NULL DEFAULT 0", "hlc_ts INTEGER NOT NULL DEFAULT 0", "hlc_counter INTEGER NOT NULL DEFAULT 0", "hlc_node TEXT NOT NULL DEFAULT ''"] },
  ];
  for (const { table, columns } of crdtMigrations) {
    const info = db.exec(`PRAGMA table_info(${table})`);
    const existing = new Set(info[0]?.values.map((row) => row[1] as string) ?? []);
    for (const colDef of columns) {
      const colName = colDef.split(" ")[0];
      if (!existing.has(colName)) {
        db.run(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
      }
    }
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

function enqueueSync(db: Database, entityType: string, entityId: string): void {
  // Deduplicate: if an entry for this entity is already pending, skip
  const existing = queryOne<{ id: number }>(
    db,
    "SELECT id FROM sync_queue WHERE entity_type = ? AND entity_id = ? AND status = 'pending'",
    [entityType, entityId],
  );
  if (!existing) {
    db.run(
      "INSERT INTO sync_queue (entity_type, entity_id) VALUES (?, ?)",
      [entityType, entityId],
    );
  }
}

function now(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

// ── Dashboard ────────────────────────────────────────────

export async function getDashboardStats(): Promise<DashboardStats> {
  const db = await getDb();
  const total_patients = queryOne<{ c: number }>(db, "SELECT COUNT(*) as c FROM patients WHERE is_deleted = 0")!.c;
  const todays_appointments = queryOne<{ c: number }>(
    db,
    "SELECT COUNT(*) as c FROM appointments WHERE is_deleted = 0 AND date(datetime) = date('now','localtime')",
  )!.c;
  const pending_bills = queryOne<{ c: number }>(
    db,
    "SELECT COUNT(*) as c FROM bills WHERE is_deleted = 0 AND status = 'Pending'",
  )!.c;
  const rev = queryOne<{ r: number }>(
    db,
    "SELECT COALESCE(SUM(amount), 0.0) as r FROM bills WHERE is_deleted = 0 AND status = 'Paid' AND created_at >= date('now','start of month','localtime')",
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
  const rows = queryAll<Record<string, SqlValue>>(
    db,
    "SELECT id, name, age, gender, phone, address, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM patients WHERE is_deleted = 0 ORDER BY created_at DESC",
  );
  return rows.map(toPatient);
}

export async function createPatient(p: CreatePatient): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const hlc = tickHlc();
  db.run(
    "INSERT INTO patients (id, name, age, gender, phone, address, hlc_ts, hlc_counter, hlc_node) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [id, p.name, p.age, p.gender, p.phone, p.address, hlc.ts, hlc.counter, hlc.node],
  );
  enqueueSync(db, "patient", id);
  await persist(db);
  return id;
}

export async function deletePatient(id: string): Promise<void> {
  const db = await getDb();
  const hlc = tickHlc();
  db.run(
    "UPDATE patients SET is_deleted = 1, hlc_ts = ?, hlc_counter = ?, hlc_node = ?, updated_at = ? WHERE id = ?",
    [hlc.ts, hlc.counter, hlc.node, now(), id],
  );
  // Soft-delete related records
  db.run(
    "UPDATE appointments SET is_deleted = 1, hlc_ts = ?, hlc_counter = ?, hlc_node = ?, updated_at = ? WHERE patient_id = ? AND is_deleted = 0",
    [hlc.ts, hlc.counter, hlc.node, now(), id],
  );
  db.run(
    "UPDATE bills SET is_deleted = 1, hlc_ts = ?, hlc_counter = ?, hlc_node = ?, updated_at = ? WHERE patient_id = ? AND is_deleted = 0",
    [hlc.ts, hlc.counter, hlc.node, now(), id],
  );
  enqueueSync(db, "patient", id);
  await persist(db);
}

// ── Appointments ─────────────────────────────────────────

export async function listAppointments(): Promise<Appointment[]> {
  const db = await getDb();
  const rows = queryAll<Record<string, SqlValue>>(
    db,
    `SELECT a.id, a.patient_id, p.name as patient_name,
            a.doctor, a.datetime, a.status, a.notes,
            a.is_deleted, a.hlc_ts, a.hlc_counter, a.hlc_node,
            a.updated_at, a.created_at
     FROM appointments a
     LEFT JOIN patients p ON p.id = a.patient_id
     WHERE a.is_deleted = 0
     ORDER BY a.datetime DESC`,
  );
  return rows.map(toAppointment);
}

export async function createAppointment(a: { patient_id: string; doctor: string; datetime: string; notes: string }): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const hlc = tickHlc();
  db.run(
    "INSERT INTO appointments (id, patient_id, doctor, datetime, notes, hlc_ts, hlc_counter, hlc_node) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [id, a.patient_id, a.doctor, a.datetime, a.notes, hlc.ts, hlc.counter, hlc.node],
  );
  enqueueSync(db, "appointment", id);
  await persist(db);
  return id;
}

// ── Bills ────────────────────────────────────────────────

export async function listBills(): Promise<Bill[]> {
  const db = await getDb();
  const rows = queryAll<Record<string, SqlValue>>(
    db,
    `SELECT b.id, b.patient_id, p.name as patient_name,
            b.description, b.amount, b.status,
            b.is_deleted, b.hlc_ts, b.hlc_counter, b.hlc_node,
            b.updated_at, b.created_at
     FROM bills b
     LEFT JOIN patients p ON p.id = b.patient_id
     WHERE b.is_deleted = 0
     ORDER BY b.created_at DESC`,
  );
  return rows.map(toBill);
}

export async function createBill(b: { patient_id: string; description: string; amount: number }): Promise<string> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const hlc = tickHlc();
  db.run(
    "INSERT INTO bills (id, patient_id, description, amount, hlc_ts, hlc_counter, hlc_node) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, b.patient_id, b.description, b.amount, hlc.ts, hlc.counter, hlc.node],
  );
  enqueueSync(db, "bill", id);
  await persist(db);
  return id;
}

export async function markBillPaid(id: string): Promise<void> {
  const db = await getDb();
  const hlc = tickHlc();
  db.run(
    "UPDATE bills SET status = 'Paid', hlc_ts = ?, hlc_counter = ?, hlc_node = ?, updated_at = ? WHERE id = ?",
    [hlc.ts, hlc.counter, hlc.node, now(), id],
  );
  enqueueSync(db, "bill", id);
  await persist(db);
}

// ── Sync Queue ───────────────────────────────────────────

export async function getPendingSyncEntries(): Promise<SyncQueueEntry[]> {
  const db = await getDb();
  return queryAll<SyncQueueEntry>(
    db,
    `SELECT id, entity_type, entity_id, status, retry_count, error_message, created_at
     FROM sync_queue WHERE status = 'pending' ORDER BY id ASC`,
  );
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

// ── Build full record state for sync push ────────────────

export async function getEntityState(entityType: string, entityId: string): Promise<Record<string, unknown> | null> {
  const db = await getDb();
  if (entityType === "patient") {
    const row = queryOne<Record<string, SqlValue>>(
      db,
      "SELECT id, name, age, gender, phone, address, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM patients WHERE id = ?",
      [entityId],
    );
    if (!row) return null;
    return {
      id: row.id, name: row.name, age: row.age, gender: row.gender,
      phone: row.phone, address: row.address,
      is_deleted: row.is_deleted === 1,
      hlc_ts: Number(row.hlc_ts), hlc_counter: Number(row.hlc_counter), hlc_node: row.hlc_node,
      updated_at: row.updated_at, created_at: row.created_at,
    };
  }
  if (entityType === "appointment") {
    const row = queryOne<Record<string, SqlValue>>(
      db,
      "SELECT id, patient_id, doctor, datetime, status, notes, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM appointments WHERE id = ?",
      [entityId],
    );
    if (!row) return null;
    return {
      id: row.id, patient_id: row.patient_id, doctor: row.doctor,
      datetime: row.datetime, status: row.status, notes: row.notes,
      is_deleted: row.is_deleted === 1,
      hlc_ts: Number(row.hlc_ts), hlc_counter: Number(row.hlc_counter), hlc_node: row.hlc_node,
      updated_at: row.updated_at, created_at: row.created_at,
    };
  }
  if (entityType === "bill") {
    const row = queryOne<Record<string, SqlValue>>(
      db,
      "SELECT id, patient_id, description, amount, status, is_deleted, hlc_ts, hlc_counter, hlc_node, updated_at, created_at FROM bills WHERE id = ?",
      [entityId],
    );
    if (!row) return null;
    return {
      id: row.id, patient_id: row.patient_id, description: row.description,
      amount: row.amount, status: row.status,
      is_deleted: row.is_deleted === 1,
      hlc_ts: Number(row.hlc_ts), hlc_counter: Number(row.hlc_counter), hlc_node: row.hlc_node,
      updated_at: row.updated_at, created_at: row.created_at,
    };
  }
  return null;
}

// ── CRDT Merge: apply pulled data using HLC comparison ──

export async function applyPulledData(data: {
  patients: { id: string; name: string; age: number; gender: string; phone: string; address: string; is_deleted: boolean; hlc_ts: number; hlc_counter: number; hlc_node: string; updated_at: string; created_at: string }[];
  appointments: { id: string; patient_id: string; doctor: string; datetime: string; status: string; notes: string; is_deleted: boolean; hlc_ts: number; hlc_counter: number; hlc_node: string; updated_at: string; created_at: string }[];
  bills: { id: string; patient_id: string; description: string; amount: number; status: string; is_deleted: boolean; hlc_ts: number; hlc_counter: number; hlc_node: string; updated_at: string; created_at: string }[];
}): Promise<void> {
  const db = await getDb();

  for (const p of data.patients) {
    crdtUpsert(db, "patients", p.id,
      { name: p.name, age: p.age, gender: p.gender, phone: p.phone, address: p.address },
      p,
    );
  }

  for (const a of data.appointments) {
    crdtUpsert(db, "appointments", a.id,
      { patient_id: a.patient_id, doctor: a.doctor, datetime: a.datetime, status: a.status, notes: a.notes },
      a,
    );
  }

  for (const b of data.bills) {
    crdtUpsert(db, "bills", b.id,
      { patient_id: b.patient_id, description: b.description, amount: b.amount, status: b.status },
      b,
    );
  }

  await persist(db);
}

/**
 * Generic CRDT upsert: insert or update a row only if the incoming HLC wins.
 */
function crdtUpsert(
  db: Database,
  table: string,
  id: string,
  fields: Record<string, SqlValue>,
  hlcData: { is_deleted: boolean; hlc_ts: number; hlc_counter: number; hlc_node: string; updated_at: string; created_at: string },
): void {
  const existing = queryOne<{ hlc_ts: number; hlc_counter: number; hlc_node: string }>(
    db, `SELECT hlc_ts, hlc_counter, hlc_node FROM ${table} WHERE id = ?`, [id],
  );

  const incoming: HLC = { ts: hlcData.hlc_ts, counter: hlcData.hlc_counter, node: hlcData.hlc_node };

  if (existing) {
    const local: HLC = { ts: Number(existing.hlc_ts), counter: Number(existing.hlc_counter), node: existing.hlc_node as string };
    if (hlcCompare(incoming, local) <= 0) return; // local wins — skip
    const setClauses = Object.keys(fields).map((k) => `${k} = ?`);
    setClauses.push("is_deleted = ?", "hlc_ts = ?", "hlc_counter = ?", "hlc_node = ?", "updated_at = ?");
    const values: SqlValue[] = [
      ...Object.values(fields),
      hlcData.is_deleted ? 1 : 0,
      hlcData.hlc_ts, hlcData.hlc_counter, hlcData.hlc_node, hlcData.updated_at,
      id,
    ];
    db.run(`UPDATE ${table} SET ${setClauses.join(", ")} WHERE id = ?`, values);
  } else {
    const allFields = { id, ...fields, is_deleted: hlcData.is_deleted ? 1 : 0, hlc_ts: hlcData.hlc_ts, hlc_counter: hlcData.hlc_counter, hlc_node: hlcData.hlc_node, updated_at: hlcData.updated_at, created_at: hlcData.created_at };
    const cols = Object.keys(allFields).join(", ");
    const placeholders = Object.keys(allFields).map(() => "?").join(", ");
    db.run(`INSERT INTO ${table} (${cols}) VALUES (${placeholders})`, Object.values(allFields) as SqlValue[]);
  }
}

// ── Row → typed entity mappers ───────────────────────────

function toPatient(row: Record<string, SqlValue>): Patient {
  return {
    id: row.id as string,
    name: row.name as string,
    age: row.age as number,
    gender: row.gender as string,
    phone: row.phone as string,
    address: row.address as string,
    is_deleted: row.is_deleted === 1,
    hlc_ts: Number(row.hlc_ts),
    hlc_counter: Number(row.hlc_counter),
    hlc_node: row.hlc_node as string,
    updated_at: row.updated_at as string,
    created_at: row.created_at as string,
  };
}

function toAppointment(row: Record<string, SqlValue>): Appointment {
  return {
    id: row.id as string,
    patient_id: row.patient_id as string,
    patient_name: row.patient_name as string | undefined,
    doctor: row.doctor as string,
    datetime: row.datetime as string,
    status: row.status as Appointment["status"],
    notes: row.notes as string,
    is_deleted: row.is_deleted === 1,
    hlc_ts: Number(row.hlc_ts),
    hlc_counter: Number(row.hlc_counter),
    hlc_node: row.hlc_node as string,
    updated_at: row.updated_at as string,
    created_at: row.created_at as string,
  };
}

function toBill(row: Record<string, SqlValue>): Bill {
  return {
    id: row.id as string,
    patient_id: row.patient_id as string,
    patient_name: row.patient_name as string | undefined,
    description: row.description as string,
    amount: row.amount as number,
    status: row.status as Bill["status"],
    is_deleted: row.is_deleted === 1,
    hlc_ts: Number(row.hlc_ts),
    hlc_counter: Number(row.hlc_counter),
    hlc_node: row.hlc_node as string,
    updated_at: row.updated_at as string,
    created_at: row.created_at as string,
  };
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
