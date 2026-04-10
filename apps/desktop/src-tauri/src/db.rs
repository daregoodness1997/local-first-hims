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
    run_migrations(&conn);
    conn
}

fn run_migrations(conn: &Connection) {
    conn.execute_batch(
        "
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
            operation        TEXT    NOT NULL,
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
        ",
    )
    .expect("failed to run migrations");
}
