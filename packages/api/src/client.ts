import type {
  Patient,
  CreatePatient,
  Appointment,
  CreateAppointment,
  Bill,
  CreateBill,
  SyncPushRequest,
  SyncPushResponse,
  SyncPullResponse,
  LoginRequest,
  LoginResponse,
} from "@hims/shared";

export interface ApiConfig {
  baseUrl: string;
  deviceId: string;
  timeout?: number;
  token?: string;
}

export class ApiClient {
  private baseUrl: string;
  private deviceId: string;
  private timeout: number;
  private token: string | null;

  constructor(config: ApiConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.deviceId = config.deviceId;
    this.timeout = config.timeout ?? 15_000;
    this.token = config.token ?? null;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  // ── Auth ────────────────────────────────────────────

  async login(credentials: LoginRequest): Promise<LoginResponse> {
    return this.post("/api/auth/login", credentials);
  }

  async seedAdmin(): Promise<{ message: string; username: string; password: string }> {
    return this.post("/api/auth/seed", {});
  }

  async getMe(): Promise<LoginResponse["user"]> {
    return this.get("/api/auth/me");
  }

  // ── Health ──────────────────────────────────────────

  async ping(): Promise<boolean> {
    try {
      const res = await this.fetch("/health");
      return res.ok;
    } catch {
      return false;
    }
  }

  // ── Patients ────────────────────────────────────────

  async getPatients(): Promise<Patient[]> {
    return this.get("/api/patients");
  }

  async createPatient(data: CreatePatient): Promise<Patient> {
    return this.post("/api/patients", data);
  }

  async updatePatient(serverId: string, data: Partial<CreatePatient>): Promise<Patient> {
    return this.put(`/api/patients/${serverId}`, data);
  }

  async deletePatient(serverId: string): Promise<void> {
    await this.del(`/api/patients/${serverId}`);
  }

  // ── Appointments ────────────────────────────────────

  async getAppointments(): Promise<Appointment[]> {
    return this.get("/api/appointments");
  }

  async createAppointment(data: CreateAppointment): Promise<Appointment> {
    return this.post("/api/appointments", data);
  }

  async updateAppointment(serverId: string, data: Partial<CreateAppointment>): Promise<Appointment> {
    return this.put(`/api/appointments/${serverId}`, data);
  }

  async deleteAppointment(serverId: string): Promise<void> {
    await this.del(`/api/appointments/${serverId}`);
  }

  // ── Bills ───────────────────────────────────────────

  async getBills(): Promise<Bill[]> {
    return this.get("/api/bills");
  }

  async createBill(data: CreateBill): Promise<Bill> {
    return this.post("/api/bills", data);
  }

  async updateBill(serverId: string, data: Partial<CreateBill>): Promise<Bill> {
    return this.put(`/api/bills/${serverId}`, data);
  }

  async deleteBill(serverId: string): Promise<void> {
    await this.del(`/api/bills/${serverId}`);
  }

  // ── Sync ────────────────────────────────────────────

  async pushChanges(request: SyncPushRequest): Promise<SyncPushResponse> {
    return this.post("/api/sync/push", request);
  }

  async pullChanges(lastPulledAt: string | null): Promise<SyncPullResponse> {
    const params = lastPulledAt ? `?since=${encodeURIComponent(lastPulledAt)}` : "";
    return this.get(`/api/sync/pull${params}`);
  }

  // ── Internals ───────────────────────────────────────

  private async fetch(path: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Device-Id": this.deviceId,
    };

    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    try {
      return await globalThis.fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          ...headers,
          ...init?.headers,
        },
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.fetch(path);
    if (!res.ok) throw new ApiError(res.status, await res.text());
    return res.json();
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetch(path, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new ApiError(res.status, await res.text());
    return res.json();
  }

  private async put<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetch(path, {
      method: "PUT",
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new ApiError(res.status, await res.text());
    return res.json();
  }

  private async del(path: string): Promise<void> {
    const res = await this.fetch(path, { method: "DELETE" });
    if (!res.ok) throw new ApiError(res.status, await res.text());
  }
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: string,
  ) {
    super(`API error ${status}: ${body}`);
    this.name = "ApiError";
  }
}
