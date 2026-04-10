// ── Hybrid Logical Clock (CRDT) ──────────────────────────

/** Hybrid Logical Clock — provides a total order across distributed nodes. */
export interface HLC {
  ts: number;      // physical time (ms since epoch)
  counter: number; // logical counter for same-ms events
  node: string;    // device / node id for deterministic tie-breaking
}

/** Create a fresh HLC for the current wall-clock time. */
export function hlcNow(node: string): HLC {
  return { ts: Date.now(), counter: 0, node };
}

/** Increment the local HLC after a local write. */
export function hlcIncrement(local: HLC, node: string): HLC {
  const now = Date.now();
  if (now > local.ts) {
    return { ts: now, counter: 0, node };
  }
  return { ts: local.ts, counter: local.counter + 1, node };
}

/** Merge a local and remote HLC (receive event). */
export function hlcReceive(local: HLC, remote: HLC, node: string): HLC {
  const now = Date.now();
  const maxTs = Math.max(now, local.ts, remote.ts);
  if (maxTs === now && now > local.ts && now > remote.ts) {
    return { ts: now, counter: 0, node };
  }
  if (maxTs === local.ts && local.ts === remote.ts) {
    return { ts: maxTs, counter: Math.max(local.counter, remote.counter) + 1, node };
  }
  if (maxTs === local.ts) {
    return { ts: maxTs, counter: local.counter + 1, node };
  }
  return { ts: maxTs, counter: remote.counter + 1, node };
}

/**
 * Compare two HLCs. Returns < 0 if a < b, 0 if equal, > 0 if a > b.
 * This is a total order: (ts, counter, node).
 */
export function hlcCompare(a: HLC, b: HLC): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  if (a.counter !== b.counter) return a.counter - b.counter;
  if (a.node < b.node) return -1;
  if (a.node > b.node) return 1;
  return 0;
}

// ── Core Entities ────────────────────────────────────────

export type UserRole = "admin" | "doctor" | "staff";

export interface User {
  id: string;
  username: string;
  full_name: string;
  role: UserRole;
  active: boolean;
  created_at: string;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface SignupRequest {
  username: string;
  password: string;
  full_name: string;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export interface AuthSession {
  token: string;
  user: User;
}

export interface Patient {
  id: string;
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface CreatePatient {
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
}

export interface Appointment {
  id: string;
  patient_id: string;
  patient_name?: string;
  doctor: string;
  datetime: string;
  status: "Scheduled" | "Completed" | "Cancelled";
  notes: string;
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface CreateAppointment {
  patient_id: string;
  doctor: string;
  datetime: string;
  notes: string;
}

export interface Bill {
  id: string;
  patient_id: string;
  patient_name?: string;
  description: string;
  amount: number;
  status: "Pending" | "Paid";
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface CreateBill {
  patient_id: string;
  description: string;
  amount: number;
}

export interface DashboardStats {
  total_patients: number;
  todays_appointments: number;
  pending_bills: number;
  monthly_revenue: number;
}

// ── Sync Types ──────────────────────────────────────────

export type SyncEntityType = "patient" | "appointment" | "bill";
export type SyncOperation = "create" | "update" | "delete";
export type SyncStatus = "pending" | "synced" | "failed";

export interface SyncQueueEntry {
  id: number;
  entity_type: SyncEntityType;
  entity_id: string;
  status: SyncStatus;
  retry_count: number;
  error_message: string | null;
  created_at: string;
}

/**
 * State-based CRDT sync: push full record states with HLC.
 */
export interface SyncPushRequest {
  device_id: string;
  changes: {
    patients: SyncRecordState[];
    appointments: SyncRecordState[];
    bills: SyncRecordState[];
  };
}

/** A full record state for CRDT merge. */
export interface SyncRecordState {
  id: string;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  is_deleted: boolean;
  data: Record<string, unknown>;
}

export interface SyncPushResponse {
  merged: {
    patients: SyncPullPatient[];
    appointments: SyncPullAppointment[];
    bills: SyncPullBill[];
  };
}

export interface SyncPullResponse {
  patients: SyncPullPatient[];
  appointments: SyncPullAppointment[];
  bills: SyncPullBill[];
  server_time: string;
}

export interface SyncPullPatient {
  id: string;
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface SyncPullAppointment {
  id: string;
  patient_id: string;
  patient_name?: string;
  doctor: string;
  datetime: string;
  status: string;
  notes: string;
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface SyncPullBill {
  id: string;
  patient_id: string;
  patient_name?: string;
  description: string;
  amount: number;
  status: string;
  is_deleted: boolean;
  hlc_ts: number;
  hlc_counter: number;
  hlc_node: string;
  updated_at: string;
  created_at: string;
}

export interface SyncState {
  is_online: boolean;
  is_syncing: boolean;
  last_synced_at: string | null;
  pending_count: number;
  failed_count: number;
}
