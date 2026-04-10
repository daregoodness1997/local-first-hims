import type {
  SyncQueueEntry,
  SyncPushEntry,
  SyncPushResultItem,
  SyncPushErrorItem,
  SyncState,
  SyncEntityType,
  SyncOperation,
} from "@hims/shared";

/**
 * SyncEngine bridges the local Tauri/SQLite backend and the remote API.
 * It does NOT call Tauri or API directly — instead it relies on callbacks
 * that the consumer wires up. This keeps the package framework-agnostic.
 */

export interface SyncEngineCallbacks {
  /** Fetch all pending queue entries from local DB */
  getPendingEntries(): Promise<SyncQueueEntry[]>;

  /** Push entries to the remote server; returns synced results and any errors */
  pushToServer(entries: SyncPushEntry[]): Promise<{ synced: SyncPushResultItem[]; errors: SyncPushErrorItem[] }>;

  /** Pull new/updated records from server since `lastPulledAt` */
  pullFromServer(lastPulledAt: string | null): Promise<{
    patients: unknown[];
    appointments: unknown[];
    bills: unknown[];
    server_time: string;
  }>;

  /** Mark queue entries as synced (by their local IDs) */
  markSynced(entryIds: number[]): Promise<void>;

  /** Mark queue entries as failed with error message */
  markFailed(entryIds: number[], error: string): Promise<void>;

  /** Apply pulled records into local DB (upsert by server_id) */
  applyPulledData(data: {
    patients: unknown[];
    appointments: unknown[];
    bills: unknown[];
  }): Promise<void>;

  /** Get/set the last pulled timestamp */
  getLastPulledAt(): Promise<string | null>;
  setLastPulledAt(timestamp: string): Promise<void>;

  /** Get count of pending + failed entries */
  getQueueCounts(): Promise<{ pending: number; failed: number }>;
}

export class SyncEngine {
  private callbacks: SyncEngineCallbacks;
  private _isSyncing = false;

  constructor(callbacks: SyncEngineCallbacks) {
    this.callbacks = callbacks;
  }

  get isSyncing(): boolean {
    return this._isSyncing;
  }

  /**
   * Run a full sync cycle: push local changes, then pull remote changes.
   * Returns the resulting sync state.
   */
  async sync(): Promise<SyncState> {
    if (this._isSyncing) {
      return this.getState();
    }

    this._isSyncing = true;
    try {
      await this.push();
      await this.pull();
    } finally {
      this._isSyncing = false;
    }

    return this.getState();
  }

  /** Push pending local changes to the server. */
  async push(): Promise<void> {
    const entries = await this.callbacks.getPendingEntries();
    if (entries.length === 0) return;

    const pushEntries: (SyncPushEntry & { _localId: number })[] = entries.map((e) => ({
      _localId: e.id,
      idempotency_key: e.idempotency_key,
      entity_type: e.entity_type as SyncEntityType,
      operation: e.operation as SyncOperation,
      server_id: null,
      payload: { ...JSON.parse(e.payload) as Record<string, unknown>, _local_entity_id: e.entity_id },
    }));

    try {
      const { synced: results, errors } = await this.callbacks.pushToServer(pushEntries);

      // Mark successfully synced entries
      const syncedIds = results.map((r) => r.local_id);
      if (syncedIds.length > 0) {
        await this.callbacks.markSynced(syncedIds);
      }

      // Conflict errors: server has a newer version. Mark these as synced
      // (discard local change) — the next pull will bring the server version.
      const conflictIds = errors
        .filter((e) => e.error.startsWith("conflict:"))
        .map((e) => e.local_id);
      if (conflictIds.length > 0) {
        await this.callbacks.markSynced(conflictIds);
      }

      // Non-conflict errors: mark as failed for retry
      const retriableErrors = errors.filter((e) => !e.error.startsWith("conflict:"));
      if (retriableErrors.length > 0) {
        const failedIds = retriableErrors.map((e) => e.local_id);
        const errorMsg = retriableErrors.map((e) => e.error).join("; ");
        await this.callbacks.markFailed(failedIds, errorMsg);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const allIds = entries.map((e) => e.id);
      await this.callbacks.markFailed(allIds, message);
    }
  }

  /** Pull remote changes and apply them locally. */
  async pull(): Promise<void> {
    const lastPulledAt = await this.callbacks.getLastPulledAt();

    try {
      const data = await this.callbacks.pullFromServer(lastPulledAt);

      await this.callbacks.applyPulledData({
        patients: data.patients,
        appointments: data.appointments,
        bills: data.bills,
      });

      await this.callbacks.setLastPulledAt(data.server_time);
    } catch {
      // Pull failures are non-fatal; we'll retry next cycle
    }
  }

  /** Get the current sync state snapshot. */
  async getState(): Promise<SyncState> {
    const counts = await this.callbacks.getQueueCounts();
    const lastSyncedAt = await this.callbacks.getLastPulledAt();

    return {
      is_online: true, // Caller should overlay network status
      is_syncing: this._isSyncing,
      last_synced_at: lastSyncedAt,
      pending_count: counts.pending,
      failed_count: counts.failed,
    };
  }
}
