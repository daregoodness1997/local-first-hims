import type {
  Patient,
  CreatePatient,
  Appointment,
  Bill,
  DashboardStats,
  AuthSession,
  LoginRequest,
  LoginResponse,
  SignupRequest,
  UserRole,
} from "@hims/shared";
import * as browserDb from "./browser-db";

const API_URL = "http://localhost:3000";

function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/**
 * Returns the string value to use in <option> elements for a patient.
 * Both Tauri and browser modes use the local numeric id.
 */
export function getPatientOptionValue(p: Patient): string {
  return String(p.id);
}

// ── Auth ─────────────────────────────────────────────────

/** Shape returned by the Tauri get_auth_session command (flat Rust struct). */
interface TauriAuthSession {
  token: string;
  user_id: string;
  username: string;
  full_name: string;
  role: string;
}

function tauriSessionToAuthSession(raw: TauriAuthSession): AuthSession {
  return {
    token: raw.token,
    user: {
      id: raw.user_id,
      username: raw.username,
      full_name: raw.full_name,
      role: raw.role as UserRole,
      active: true,
      created_at: "",
    },
  };
}

export async function getAuthSession(): Promise<AuthSession | null> {
  if (isTauri()) {
    const raw = await tauriInvoke<TauriAuthSession | null>("get_auth_session");
    if (!raw) return null;
    return tauriSessionToAuthSession(raw);
  }
  return browserDb.getAuthSession();
}

export async function saveAuthSession(session: AuthSession): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("save_auth_session", {
      session: {
        token: session.token,
        user_id: session.user.id,
        username: session.user.username,
        full_name: session.user.full_name,
        role: session.user.role,
      },
    });
    return;
  }
  await browserDb.saveAuthSession(session);
}

export async function clearAuthSession(): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("clear_auth_session");
    return;
  }
  await browserDb.clearAuthSession();
}

export async function login(credentials: LoginRequest): Promise<LoginResponse> {
  try {
    const res = await fetch(`${API_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    if (!res.ok) {
      throw new Error(`${res.status}`);
    }
    return res.json() as Promise<LoginResponse>;
  } catch (err) {
    // If offline, try to restore a cached session so the user can continue working
    if (isTauri()) {
      const cached = await tauriInvoke<TauriAuthSession | null>("get_auth_session");
      if (cached) {
        const session = tauriSessionToAuthSession(cached);
        return { token: session.token, user: session.user };
      }
    } else {
      const cached = await browserDb.getAuthSession();
      if (cached) {
        return { token: cached.token, user: cached.user };
      }
    }
    throw err;
  }
}

export async function signup(data: SignupRequest): Promise<LoginResponse> {
  const res = await fetch(`${API_URL}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `${res.status}`);
  }
  return res.json() as Promise<LoginResponse>;
}

// ── Dashboard ────────────────────────────────────────────

export async function getDashboardStats(): Promise<DashboardStats> {
  if (isTauri()) return tauriInvoke("get_dashboard_stats");
  return browserDb.getDashboardStats();
}

// ── Patients ─────────────────────────────────────────────

export async function listPatients(): Promise<Patient[]> {
  if (isTauri()) return tauriInvoke("list_patients");
  return browserDb.listPatients();
}

export async function createPatient(patient: CreatePatient): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("create_patient", { patient });
    return;
  }
  await browserDb.createPatient(patient);
}

export async function deletePatient(id: number): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("delete_patient", { id });
    return;
  }
  await browserDb.deletePatient(id);
}

// ── Appointments ─────────────────────────────────────────

export async function listAppointments(): Promise<Appointment[]> {
  if (isTauri()) return tauriInvoke("list_appointments");
  return browserDb.listAppointments();
}

export async function createAppointment(appt: {
  patient_id: string;
  doctor: string;
  datetime: string;
  notes: string;
}): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("create_appointment", {
      appointment: { ...appt, patient_id: parseInt(appt.patient_id, 10) },
    });
    return;
  }
  await browserDb.createAppointment({
    patient_id: parseInt(appt.patient_id, 10),
    doctor: appt.doctor,
    datetime: appt.datetime,
    notes: appt.notes,
  });
}

// ── Bills ────────────────────────────────────────────────

export async function listBills(): Promise<Bill[]> {
  if (isTauri()) return tauriInvoke("list_bills");
  return browserDb.listBills();
}

export async function createBill(bill: {
  patient_id: string;
  description: string;
  amount: number;
}): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("create_bill", {
      bill: { ...bill, patient_id: parseInt(bill.patient_id, 10) },
    });
    return;
  }
  await browserDb.createBill({
    patient_id: parseInt(bill.patient_id, 10),
    description: bill.description,
    amount: bill.amount,
  });
}

export async function markBillPaid(bill: Bill): Promise<void> {
  if (isTauri()) {
    await tauriInvoke("mark_bill_paid", { id: bill.id });
    return;
  }
  await browserDb.markBillPaid(bill.id);
}

// ── Sync ─────────────────────────────────────────────────

export async function retryFailedSync(): Promise<number> {
  if (isTauri()) return tauriInvoke("retry_failed_sync");
  return browserDb.retryFailedSync();
}
