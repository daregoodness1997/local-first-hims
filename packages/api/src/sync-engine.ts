import type {
  SyncQueueEntry,
  SyncRecordState,
  SyncPullResponse,
  SyncPushResponse,
  SyncState,
} from "@hims/shared";

/**
 * SyncEngine bridges the local Tauri/SQLite backend and the remote API.
 * Uses state-based CRDT sync: pushes full record states with HLC timestamps,
 * and merges pulled records using HLC comparison.
 */

export interface SyncEngineCallbacks {
  /** Fetch all pending queue entries from local DB */
  getPendingEntries(): Promise<SyncQueueEntry[]>;

  /** Get the full record state for a given entity */
  getEntityState(entityType: string, entityId: string): Promise<Record<string, unknown> | null>;

  /** Push record states to the remote server; returns merged results */
  pushToServer(
    patients: SyncRecordState[],
    appointments: SyncRecordState[],
    bills: SyncRecordState[],
  ): Promise<SyncPushResponse>;

  /** Pull new/updated records from server since `lastPulledAt` */
  pullFromServer(lastPulledAt: string | null): Promise<SyncPullResponse>;

  /** Mark queue entries as synced (by their queue IDs) */
  markSynced(entryIds: number[]): Promise<void>;

  /** Mark queue entries as failed with error message */
  markFailed(entryIds: number[], error: string): Promise<void>;

  /** Apply pulled/merged records into local DB (CRDT merge by HLC) */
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

  /** Push pending local changes to the server using state-based CRDT. */
  async push(): Promise<void> {
    const entries = await this.callbacks.getPendingEntries();
    if (entries.length === 0) return;

    // Deduplicate by entity — multiple queue entries for the same entity
    // collapse to a single state push.
    const seen = new Set<string>();
    const patients: SyncRecordState[] = [];
    const appointments: SyncRecordState[] = [];
    const bills: SyncRecordState[] = [];

    for (const entry of entries) {
      const key = `${entry.entity_type}:${entry.entity_id}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const state = await this.callbacks.getEntityState(entry.entity_type, entry.entity_id);
      if (!state) continue;

      const rec: SyncRecordState = {
        id: state.id as string,
        hlc_ts: state.hlc_ts as number,
        hlc_counter: state.hlc_counter as number,
        hlc_node: state.hlc_node as string,
        is_deleted: state.is_deleted as boolean,
        data: state,
      };

      if (entry.entity_type === "patient") patients.push(rec);
      else if (entry.entity_type === "appointment") appointments.push(rec);
      else if (entry.entity_type === "bill") bills.push(rec);
    }

    try {
      const response = await this.callbacks.pushToServer(patients, appointments, bills);

      // Apply merged results back (server may have won some fields)
      await this.callbacks.applyPulledData(response.merged);

      // Mark all queue entries as synced
      const allIds = entries.map((e) => e.id);
      await this.callbacks.markSynced(allIds);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const allIds = entries.map((e) => e.id);
      await this.callbacks.markFailed(allIds, message);
    }
  }

  /** Pull remote changes and apply them locally using CRDT merge. */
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
      is_online: true,
      is_syncing: this._isSyncing,
      last_synced_at: lastSyncedAt,
      pending_count: counts.pending,
      failed_count: counts.failed,
    };
  }
}
