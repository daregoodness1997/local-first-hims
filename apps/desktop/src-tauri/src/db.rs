use rusqlite::Connection;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

pub fn get_db_path(app_handle: &tauri::AppHandle) -> PathBuf {
    let app_dir = app_handle
        .path()
        .app_data_dir()
        .expect("failed to resolve app data dir");
    fs::create_dir_all(&app_dir).expect("failed to create app data dir");
    app_dir.join("hims.db")
}

pub fn init_db(db_path: &PathBuf) -> Connection {
    let conn = Connection::open(db_path).expect("failed to open database");
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")
        .expect("failed to set pragmas");
    migrate_legacy_schema(&conn);
    run_migrations(&conn);
    conn
}

/// If the existing DB has the old INTEGER-PK schema, drop all tables and start
/// fresh. The old numeric IDs are incompatible with the UUID-based CRDT schema.
fn migrate_legacy_schema(conn: &Connection) {
    let has_patients: bool = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='patients'",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        > 0;

    if !has_patients {
        return;
    }

    // Check if the id column is INTEGER (old schema) vs TEXT (new schema)
    let id_type: String = conn
        .query_row(
            "SELECT type FROM pragma_table_info('patients') WHERE name = 'id'",
            [],
            |r| r.get(0),
        )
        .unwrap_or_default();

    if id_type.to_uppercase() == "INTEGER" {
        conn.execute_batch(
            "
            DROP TABLE IF EXISTS sync_queue;
            DROP TABLE IF EXISTS bills;
            DROP TABLE IF EXISTS appointments;
            DROP TABLE IF EXISTS patients;
            DROP TABLE IF EXISTS sync_meta;
            DROP TABLE IF EXISTS auth_session;
            ",
        )
        .expect("failed to drop legacy tables");
        return;
    }

    // Existing TEXT-PK schema but possibly missing CRDT columns — add them.
    let columns: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT name FROM pragma_table_info('patients')")
            .expect("failed to query table_info");
        stmt.query_map([], |r| r.get(0))
            .expect("failed to read table_info")
            .filter_map(|r| r.ok())
            .collect()
    };

    let col_set: std::collections::HashSet<&str> = columns.iter().map(|s| s.as_str()).collect();

    let crdt_tables = ["patients", "appointments", "bills"];
    let crdt_cols = [
        ("is_deleted", "INTEGER NOT NULL DEFAULT 0"),
        ("hlc_ts", "INTEGER NOT NULL DEFAULT 0"),
        ("hlc_counter", "INTEGER NOT NULL DEFAULT 0"),
        ("hlc_node", "TEXT NOT NULL DEFAULT ''"),
    ];

    // Re-check each table independently
    for table in &crdt_tables {
        let table_cols: Vec<String> = {
            let mut stmt = conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{}')", table))
                .expect("failed to query table_info");
            stmt.query_map([], |r| r.get(0))
                .expect("failed to read table_info")
                .filter_map(|r| r.ok())
                .collect()
        };
        let table_col_set: std::collections::HashSet<&str> =
            table_cols.iter().map(|s| s.as_str()).collect();

        for (col_name, col_def) in &crdt_cols {
            if !table_col_set.contains(col_name) {
                conn.execute_batch(&format!(
                    "ALTER TABLE {} ADD COLUMN {} {};",
                    table, col_name, col_def
                ))
                .expect(&format!("failed to add column {} to {}", col_name, table));
            }
        }
    }
}

fn run_migrations(conn: &Connection) {
    conn.execute_batch(
        "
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
        ",
    )
    .expect("failed to run migrations");
}
