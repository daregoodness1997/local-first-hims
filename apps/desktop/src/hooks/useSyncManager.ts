import { useEffect, useState, useRef, useCallback } from "react";
import { ApiClient, SyncManager } from "@hims/api";
import type { SyncEngineCallbacks } from "@hims/api";
import type {
  SyncState,
  SyncQueueEntry,
  SyncRecordState,
  SyncPushResponse,
  SyncPullResponse,
} from "@hims/shared";
import * as browserDb from "../services/browser-db";

function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const DEFAULT_STATE: SyncState = {
  is_online: false,
  is_syncing: false,
  last_synced_at: null,
  pending_count: 0,
  failed_count: 0,
};

/**
 * Creates the SyncEngineCallbacks that bridge @hims/api to Tauri invoke calls.
 * Uses state-based CRDT sync with HLC timestamps.
 */
function createTauriCallbacks(client: ApiClient): SyncEngineCallbacks {
  return {
    async getPendingEntries(): Promise<SyncQueueEntry[]> {
      return tauriInvoke("get_pending_sync_entries");
    },

    async getEntityState(entityType: string, entityId: string): Promise<Record<string, unknown> | null> {
      return tauriInvoke("get_entity_state", { entityType, entityId });
    },

    async pushToServer(
      patients: SyncRecordState[],
      appointments: SyncRecordState[],
      bills: SyncRecordState[],
    ): Promise<SyncPushResponse> {
      const deviceId = await getDeviceId();
      return client.pushChanges({
        device_id: deviceId,
        changes: { patients, appointments, bills },
      });
    },

    async pullFromServer(lastPulledAt: string | null): Promise<SyncPullResponse> {
      return client.pullChanges(lastPulledAt);
    },

    async markSynced(entryIds: number[]): Promise<void> {
      await tauriInvoke("mark_sync_entries_synced", { ids: entryIds });
    },

    async markFailed(entryIds: number[], error: string): Promise<void> {
      await tauriInvoke("mark_sync_entries_failed", { ids: entryIds, error });
    },

    async applyPulledData(data: { patients: unknown[]; appointments: unknown[]; bills: unknown[] }): Promise<void> {
      await tauriInvoke("apply_pulled_data", {
        patients: data.patients,
        appointments: data.appointments,
        bills: data.bills,
      });
    },

    async getLastPulledAt(): Promise<string | null> {
      return tauriInvoke("get_sync_meta", { key: "last_pulled_at" });
    },

    async setLastPulledAt(timestamp: string): Promise<void> {
      await tauriInvoke("set_sync_meta", { key: "last_pulled_at", value: timestamp });
    },

    async getQueueCounts(): Promise<{ pending: number; failed: number }> {
      return tauriInvoke("get_sync_queue_counts");
    },
  };
}

/**
 * Creates the SyncEngineCallbacks that bridge @hims/api to browser sql.js DB.
 * Uses state-based CRDT sync with HLC timestamps.
 */
function createBrowserCallbacks(client: ApiClient): SyncEngineCallbacks {
  return {
    async getPendingEntries(): Promise<SyncQueueEntry[]> {
      return browserDb.getPendingSyncEntries();
    },

    async getEntityState(entityType: string, entityId: string): Promise<Record<string, unknown> | null> {
      return browserDb.getEntityState(entityType, entityId);
    },

    async pushToServer(
      patients: SyncRecordState[],
      appointments: SyncRecordState[],
      bills: SyncRecordState[],
    ): Promise<SyncPushResponse> {
      const deviceId = await getBrowserDeviceId();
      return client.pushChanges({
        device_id: deviceId,
        changes: { patients, appointments, bills },
      });
    },

    async pullFromServer(lastPulledAt: string | null): Promise<SyncPullResponse> {
      return client.pullChanges(lastPulledAt);
    },

    async markSynced(entryIds: number[]): Promise<void> {
      await browserDb.markSyncEntriesSynced(entryIds);
    },

    async markFailed(entryIds: number[], error: string): Promise<void> {
      await browserDb.markSyncEntriesFailed(entryIds, error);
    },

    async applyPulledData(data: { patients: unknown[]; appointments: unknown[]; bills: unknown[] }): Promise<void> {
      await browserDb.applyPulledData(data as Parameters<typeof browserDb.applyPulledData>[0]);
    },

    async getLastPulledAt(): Promise<string | null> {
      return browserDb.getSyncMeta("last_pulled_at");
    },

    async setLastPulledAt(timestamp: string): Promise<void> {
      await browserDb.setSyncMeta("last_pulled_at", timestamp);
    },

    async getQueueCounts(): Promise<{ pending: number; failed: number }> {
      return browserDb.getSyncQueueCounts();
    },
  };
}

async function getDeviceId(): Promise<string> {
  let id = await tauriInvoke<string | null>("get_sync_meta", { key: "device_id" });
  if (!id) {
    id = crypto.randomUUID();
    await tauriInvoke("set_sync_meta", { key: "device_id", value: id });
  }
  return id;
}

async function getBrowserDeviceId(): Promise<string> {
  let id = await browserDb.getSyncMeta("device_id");
  if (!id) {
    id = crypto.randomUUID();
    await browserDb.setSyncMeta("device_id", id);
  }
  return id;
}

export function useSyncManager(serverUrl: string, token: string | null) {
  const [syncState, setSyncState] = useState<SyncState>(DEFAULT_STATE);
  const managerRef = useRef<SyncManager | null>(null);

  useEffect(() => {
    if (!token) {
      setSyncState(DEFAULT_STATE);
      return;
    }

    const client = new ApiClient({ baseUrl: serverUrl, deviceId: "init", token });
    const callbacks = isTauri() ? createTauriCallbacks(client) : createBrowserCallbacks(client);

    const manager = new SyncManager({
      client,
      callbacks,
      syncIntervalMs: 60_000,
    });

    manager.onStateChange(setSyncState);
    manager.start();
    managerRef.current = manager;

    // Sync whenever the window regains focus
    let cleanupFocus: (() => void) | null = null;

    if (isTauri()) {
      // Use Tauri's native window focus event — DOM focus doesn't fire
      // reliably when the OS window is re-activated.
      let unlisten: (() => void) | null = null;
      import("@tauri-apps/api/event").then(({ listen }) => {
        listen("tauri://focus", () => {
          manager.triggerSync();
        }).then((fn) => {
          unlisten = fn;
        });
      });
      cleanupFocus = () => unlisten?.();
    } else {
      const onFocus = () => { manager.triggerSync(); };
      window.addEventListener("focus", onFocus);
      cleanupFocus = () => window.removeEventListener("focus", onFocus);
    }

    return () => {
      cleanupFocus?.();
      manager.stop();
      managerRef.current = null;
    };
  }, [serverUrl, token]);

  const triggerSync = useCallback(async () => {
    if (managerRef.current) {
      await managerRef.current.triggerSync();
    }
  }, []);

  const refreshState = useCallback(async () => {
    if (managerRef.current) {
      await managerRef.current.refreshState();
    }
  }, []);

  const retryFailed = useCallback(async () => {
    if (isTauri()) {
      await tauriInvoke("retry_failed_sync");
    } else {
      await browserDb.retryFailedSync();
    }
    if (managerRef.current) {
      await managerRef.current.triggerSync();
    }
  }, []);

  return { syncState, triggerSync, refreshState, retryFailed };
}
