# Offline HIMS — Hospital Information Management System

An offline-first hospital information management system built with Tauri, React, and Express. Designed for clinics and hospitals in low-connectivity environments, it stores all data locally in SQLite and syncs to a central PostgreSQL server when online.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Monorepo | pnpm workspaces + Turborepo 2 |
| Desktop shell | Tauri 2 (Rust) |
| Desktop frontend | React 19 + Vite 6 + TypeScript 5.7 |
| Local database | SQLite via `rusqlite` (bundled, WAL mode) |
| API server | Express 5 + TypeScript |
| Server database | PostgreSQL via Prisma 6 ORM |
| Authentication | JWT (7-day expiry) + bcrypt password hashing |
| Sync library | Framework-agnostic TypeScript (`@hims/api`) |

---

## Architecture Overview

```mermaid
graph TB
    subgraph Desktop["Tauri Desktop App"]
        direction TB
        UI["React Frontend<br/>(Pages, Components, Hooks)"]
        Backend["backend.ts<br/>Unified Data Layer"]
        TauriCmd["Tauri Commands<br/>(Rust)"]
        SQLite["SQLite Database<br/>(WAL mode)"]

        UI --> Backend
        Backend -->|"invoke()"| TauriCmd
        TauriCmd --> SQLite
    end

    subgraph SyncLib["@hims/api Package"]
        direction TB
        SyncMgr["SyncManager<br/>(Orchestrator)"]
        SyncEng["SyncEngine<br/>(Push/Pull Logic)"]
        NetMon["NetworkMonitor<br/>(Connectivity Ping)"]
        ApiClient["ApiClient<br/>(HTTP Client)"]

        SyncMgr --> SyncEng
        SyncMgr --> NetMon
        SyncEng --> ApiClient
    end

    subgraph Server["Express API Server"]
        direction TB
        Routes["REST Routes<br/>(Auth, Patients, Appointments,<br/>Bills, Dashboard, Sync)"]
        AuthMW["Auth Middleware<br/>(JWT Verify)"]
        PrismaORM["Prisma ORM"]
        Postgres["PostgreSQL"]

        Routes --> AuthMW
        Routes --> PrismaORM
        PrismaORM --> Postgres
    end

    Backend -->|"Tauri mode"| TauriCmd
    Backend -.->|"Browser mode"| Routes
    UI --> SyncMgr
    NetMon -->|"HEAD /health<br/>every 30s"| Routes
    ApiClient -->|"POST /api/sync/push<br/>GET /api/sync/pull"| Routes
```

---

## Monorepo Structure

```
offline-hims/
├── apps/
│   ├── api/                 # Express server (PostgreSQL, Prisma, JWT auth)
│   │   ├── prisma/          # Schema + migrations
│   │   └── src/
│   │       ├── index.ts     # Server entry point
│   │       ├── lib/         # Auth middleware, Prisma client
│   │       └── routes/      # REST endpoint handlers
│   └── desktop/             # Tauri desktop application
│       ├── src/             # React frontend
│       │   ├── components/  # Layout, SyncStatusBar
│       │   ├── hooks/       # useAuth, useSyncManager
│       │   ├── pages/       # Dashboard, Patients, Appointments, Billing, Settings
│       │   └── services/    # backend.ts (Tauri/Browser dual-mode data layer)
│       └── src-tauri/       # Rust backend
│           └── src/
│               ├── commands.rs  # All Tauri IPC commands
│               ├── db.rs        # SQLite schema + connection
│               └── models.rs    # Serde-serializable structs
├── packages/
│   ├── api/                 # Framework-agnostic sync library (@hims/api)
│   │   └── src/
│   │       ├── client.ts        # HTTP API client
│   │       ├── sync-engine.ts   # Push/pull sync logic
│   │       ├── sync-manager.ts  # Lifecycle orchestrator
│   │       └── network-monitor.ts # Connectivity detection
│   └── shared/              # Shared TypeScript types (@hims/shared)
│       └── src/index.ts     # All entity, auth, and sync type definitions
├── turbo.json               # Turborepo pipeline config
└── pnpm-workspace.yaml      # Workspace package globs
```

---

## Sync Architecture

The system follows an **offline-first** design. All writes go to the local SQLite database first, then sync to the server when connectivity is available.

```mermaid
sequenceDiagram
    participant User
    participant React as React UI
    participant Tauri as Tauri Commands
    participant DB as SQLite
    participant SM as SyncManager
    participant NM as NetworkMonitor
    participant API as Express Server
    participant PG as PostgreSQL

    Note over User, PG: Write Path (Offline-First)
    User->>React: Create patient
    React->>Tauri: invoke("create_patient")
    Tauri->>DB: INSERT INTO patients
    Tauri->>DB: INSERT INTO sync_queue<br/>(status='pending')
    Tauri-->>React: Return local ID

    Note over User, PG: Network Detection
    loop Every 30 seconds
        NM->>API: HEAD /health
        API-->>NM: 200 OK / timeout
    end
    NM->>SM: Online status changed

    Note over User, PG: Push Phase
    SM->>Tauri: getPendingEntries()
    Tauri->>DB: SELECT FROM sync_queue<br/>WHERE status='pending'
    DB-->>SM: Pending entries
    SM->>API: POST /api/sync/push<br/>{entries[], device_id}
    API->>PG: INSERT/UPDATE/DELETE entities
    PG-->>API: Server UUIDs
    API-->>SM: {synced[], errors[]}
    SM->>Tauri: set_entity_server_id()<br/>for each synced entry
    Tauri->>DB: UPDATE SET server_id=UUID
    SM->>Tauri: markSynced(ids)

    Note over User, PG: Pull Phase
    SM->>Tauri: getLastPulledAt()
    Tauri->>DB: SELECT FROM sync_meta
    SM->>API: GET /api/sync/pull?since=timestamp
    API->>PG: SELECT WHERE updatedAt > since
    PG-->>API: Changed records
    API-->>SM: {patients[], appointments[],<br/>bills[], server_time}
    SM->>Tauri: apply_pulled_data()
    Tauri->>DB: UPSERT by server_id<br/>(ON CONFLICT DO UPDATE)
    SM->>Tauri: setLastPulledAt(server_time)
```

### Sync Details

| Aspect | Implementation |
|---|---|
| **Queue** | Every local write inserts a row into `sync_queue` with `status='pending'` |
| **Device identity** | `crypto.randomUUID()` generated on first use, persisted in `sync_meta` |
| **Push** | Pending entries are batched and sent via `POST /api/sync/push`. Server returns UUIDs for created entities. |
| **Pull** | `GET /api/sync/pull?since=<ISO timestamp>` returns all records modified after the cursor. Omitting `since` pulls everything. |
| **Conflict resolution** | Last-write-wins via `ON CONFLICT(server_id) DO UPDATE` upserts. Server `updatedAt` is authoritative. |
| **Auto-sync interval** | 60 seconds when online |
| **Retry** | Failed entries increment `retry_count`. Users can manually retry from the Settings page or the sync status bar. |

---

## Database Schemas

### PostgreSQL (Server — Prisma)

```mermaid
erDiagram
    Patient {
        UUID id PK
        String name
        Int age
        String gender
        String phone
        String address
        DateTime updatedAt
        DateTime createdAt
    }
    Appointment {
        UUID id PK
        UUID patientId FK
        String doctor
        String datetime
        String status
        String notes
        DateTime updatedAt
        DateTime createdAt
    }
    Bill {
        UUID id PK
        UUID patientId FK
        String description
        Float amount
        String status
        DateTime updatedAt
        DateTime createdAt
    }
    User {
        UUID id PK
        String username UK
        String password
        String fullName
        String role
        Boolean active
        DateTime createdAt
    }
    SyncDevice {
        UUID id PK
        UUID userId FK
        DateTime lastSeenAt
        DateTime lastPushedAt
    }

    Patient ||--o{ Appointment : "has"
    Patient ||--o{ Bill : "has"
    User ||--o{ SyncDevice : "owns"
```

### SQLite (Desktop — Local)

| Table | Purpose |
|---|---|
| `patients` | Local patient records. `id` (autoincrement) + `server_id` (UUID, null until synced) |
| `appointments` | Local appointments. FK → `patients(id)` |
| `bills` | Local bills. FK → `patients(id)` |
| `sync_queue` | Outbound sync queue. Tracks entity changes with `status` (pending/synced/failed) |
| `sync_meta` | Key-value store for `device_id` and `last_pulled_at` |
| `auth_session` | Singleton row (id=1) storing the current JWT session |

---

## API Endpoints

### Authentication

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/login` | Public | Login with username/password; returns JWT + user |
| `POST` | `/api/auth/signup` | Public | Self-register as `staff` role; returns JWT + user |
| `POST` | `/api/auth/register` | Admin | Admin creates a user with any role |
| `GET` | `/api/auth/me` | Bearer | Returns the authenticated user |

### Patients

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/patients` | Bearer | List all patients (ordered by `created_at` DESC) |
| `GET` | `/api/patients/:id` | Bearer | Get a single patient by UUID |
| `POST` | `/api/patients` | Bearer | Create a patient |
| `PUT` | `/api/patients/:id` | Bearer | Update patient fields |
| `DELETE` | `/api/patients/:id` | Bearer | Delete a patient |

### Appointments

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/appointments` | Bearer | List all appointments with patient data |
| `GET` | `/api/appointments/:id` | Bearer | Get a single appointment |
| `POST` | `/api/appointments` | Bearer | Create an appointment |
| `PUT` | `/api/appointments/:id` | Bearer | Update appointment fields/status |
| `DELETE` | `/api/appointments/:id` | Bearer | Delete an appointment |

### Bills

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/bills` | Bearer | List all bills with patient data |
| `GET` | `/api/bills/:id` | Bearer | Get a single bill |
| `POST` | `/api/bills` | Bearer | Create a bill |
| `PUT` | `/api/bills/:id` | Bearer | Update bill fields/status |
| `DELETE` | `/api/bills/:id` | Bearer | Delete a bill |

### Dashboard

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/dashboard/stats` | Public | Get aggregate stats (patients, appointments, bills, revenue) |

### Sync

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/sync/push` | Bearer | Push local changes to server; returns synced UUIDs and errors |
| `GET` | `/api/sync/pull?since=<ISO>` | Bearer | Pull records modified after the given timestamp |

### Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Health check — returns `{ status: "ok", timestamp }` |

---

## Authentication Flow

```mermaid
sequenceDiagram
    participant User
    participant React as React UI
    participant Auth as AuthProvider
    participant Tauri as Tauri Commands
    participant DB as SQLite
    participant API as Express Server

    Note over User, API: Login
    User->>React: Submit credentials
    React->>API: POST /api/auth/login<br/>{username, password}
    API->>API: bcrypt.compare()
    API->>API: jwt.sign(payload, secret, {expiresIn: '7d'})
    API-->>React: {token, user}
    React->>Auth: login(token, user)
    Auth->>Tauri: invoke("save_auth_session")
    Tauri->>DB: REPLACE INTO auth_session
    Auth->>Auth: Set state + localStorage

    Note over User, API: Session Restore (App Mount)
    Auth->>Tauri: invoke("get_auth_session")
    Tauri->>DB: SELECT FROM auth_session WHERE id=1
    DB-->>Auth: {token, user} or null
    Auth->>Auth: Restore state if session exists

    Note over User, API: Logout
    User->>Auth: logout()
    Auth->>Tauri: invoke("clear_auth_session")
    Tauri->>DB: DELETE FROM auth_session
    Auth->>Auth: Clear state + localStorage
```

- Passwords are hashed with **bcrypt** (cost factor 12)
- JWTs contain `sub` (user ID), `username`, and `role` claims
- The `requireAuth` middleware extracts and verifies the Bearer token on every protected request
- The `requireAdmin` middleware gates admin-only routes (e.g., `/api/auth/register`)

---

## Tauri Commands (IPC Interface)

The Rust backend exposes these commands to the React frontend via `invoke()`:

| Command | Parameters | Returns | Description |
|---|---|---|---|
| `get_dashboard_stats` | — | `DashboardStats` | Aggregate counts from SQLite |
| `list_patients` | — | `Vec<Patient>` | All patients, newest first |
| `create_patient` | `CreatePatient` | `i64` (local ID) | Insert + enqueue to sync_queue |
| `list_appointments` | — | `Vec<Appointment>` | All appointments with patient names |
| `create_appointment` | `CreateAppointment` | `i64` | Insert + enqueue to sync_queue |
| `list_bills` | — | `Vec<Bill>` | All bills with patient names |
| `create_bill` | `CreateBill` | `i64` | Insert + enqueue to sync_queue |
| `mark_bill_paid` | `id: i64` | — | Mark paid + enqueue sync update |
| `get_pending_sync_entries` | — | `Vec<SyncQueueEntry>` | Pending items from sync_queue |
| `mark_sync_entries_synced` | `ids: Vec<i64>` | — | Mark entries as synced |
| `mark_sync_entries_failed` | `ids, error` | — | Mark failed + increment retry_count |
| `get_sync_queue_counts` | — | `{pending, failed}` | Queue status counts |
| `retry_failed_sync` | — | `usize` | Reset failed → pending; returns count |
| `get_sync_meta` | `key: String` | `Option<String>` | Read from sync_meta key-value store |
| `set_sync_meta` | `key, value` | — | Write to sync_meta |
| `set_entity_server_id` | `entity_type, local_id, server_id` | — | Write server UUID to local row after push |
| `apply_pulled_data` | `patients, appointments, bills` | — | Upsert pulled records by server_id |
| `save_auth_session` | `AuthSession` | — | Persist session to singleton row |
| `get_auth_session` | — | `Option<AuthSession>` | Restore persisted session |
| `clear_auth_session` | — | — | Delete session row |

---

## Frontend Pages

| Route | Component | Description |
|---|---|---|
| `/` | Dashboard | Four stat cards: total patients, today's appointments, pending bills, monthly revenue |
| `/patients` | Patients | Patient list table + inline creation form |
| `/appointments` | Appointments | Appointment list with color-coded status badges + creation form |
| `/billing` | Billing | Bills table with Paid/Pending badges, "Mark Paid" action, creation form |
| `/settings` | Settings | Retry failed sync entries, app info |
| `/login` | Login | Username/password login form |
| `/signup` | Signup | Self-registration form (full name, username, password) |

---

## Dual-Mode Data Layer

The `backend.ts` service detects the runtime environment and routes calls accordingly:

```mermaid
flowchart LR
    React["React UI"] --> Backend["backend.ts"]
    Backend -->|"__TAURI_INTERNALS__<br/>detected"| Tauri["Tauri invoke()<br/>→ SQLite"]
    Backend -->|"Browser mode"| API["fetch()<br/>→ Express API"]
```

- **Tauri mode**: All CRUD operations go through Rust commands to local SQLite. Sync happens in the background.
- **Browser mode**: All CRUD operations go directly to the Express API via `fetch()`. No local storage or sync queue.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | — | PostgreSQL connection string for Prisma |
| `JWT_SECRET` | Yes (prod) | `hims-dev-secret-change-in-production` | Secret for signing/verifying JWTs |
| `PORT` | No | `3000` | Express server port |

---

## Getting Started

### Prerequisites

- **Node.js** ≥ 18
- **pnpm** ≥ 10
- **Rust** (for Tauri) — install via [rustup](https://rustup.rs)
- **PostgreSQL** — running instance for the API server

### Setup

```bash
# Install dependencies
pnpm install

# Configure database
cp apps/api/.env.example apps/api/.env  # Set DATABASE_URL and JWT_SECRET
pnpm db:migrate                          # Run Prisma migrations

# Start the API server
pnpm server:dev

# Start the desktop app (in a separate terminal)
pnpm desktop:dev
```

### All Scripts

| Script | Description |
|---|---|
| `pnpm server:dev` | Start API server with hot reload (tsx watch) |
| `pnpm server:start` | Start API server in production mode |
| `pnpm desktop:dev` | Start Tauri desktop app in dev mode |
| `pnpm desktop:build` | Build desktop app for distribution |
| `pnpm db:migrate` | Run Prisma migrations |
| `pnpm db:push` | Push Prisma schema to database |
| `pnpm db:studio` | Open Prisma Studio GUI |

---

## License

Private — All rights reserved.
