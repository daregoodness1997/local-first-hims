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
  id: number;
  server_id: string | null;
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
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
  id: number;
  server_id: string | null;
  patient_id: number;
  patient_name?: string;
  doctor: string;
  datetime: string;
  status: "Scheduled" | "Completed" | "Cancelled";
  notes: string;
  updated_at: string;
  created_at: string;
}

export interface CreateAppointment {
  patient_id: number;
  doctor: string;
  datetime: string;
  notes: string;
}

export interface Bill {
  id: number;
  server_id: string | null;
  patient_id: number;
  patient_name?: string;
  description: string;
  amount: number;
  status: "Pending" | "Paid";
  updated_at: string;
  created_at: string;
}

export interface CreateBill {
  patient_id: number;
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
  idempotency_key: string;
  entity_type: SyncEntityType;
  entity_id: number;
  operation: SyncOperation;
  payload: string;
  status: SyncStatus;
  retry_count: number;
  error_message: string | null;
  created_at: string;
}

export interface SyncPushRequest {
  entries: SyncPushEntry[];
  device_id: string;
  last_pulled_at: string | null;
}

export interface SyncPushEntry {
  idempotency_key: string;
  entity_type: SyncEntityType;
  operation: SyncOperation;
  server_id: string | null;
  payload: Record<string, unknown>;
}

export interface SyncPushResponse {
  synced: SyncPushResultItem[];
  errors: SyncPushErrorItem[];
}

export interface SyncPushResultItem {
  entity_type: SyncEntityType;
  local_id: number;
  server_id: string;
}

export interface SyncPushErrorItem {
  entity_type: SyncEntityType;
  local_id: number;
  error: string;
}

export interface SyncPullResponse {
  patients: SyncPullPatient[];
  appointments: SyncPullAppointment[];
  bills: SyncPullBill[];
  server_time: string;
}

export interface SyncPullPatient {
  server_id: string;
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
  updated_at: string;
  created_at: string;
}

export interface SyncPullAppointment {
  server_id: string;
  patient_server_id: string;
  patient_name?: string;
  doctor: string;
  datetime: string;
  status: string;
  notes: string;
  updated_at: string;
  created_at: string;
}

export interface SyncPullBill {
  server_id: string;
  patient_server_id: string;
  patient_name?: string;
  description: string;
  amount: number;
  status: string;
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
