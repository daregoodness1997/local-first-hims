import { createContext, useContext } from "react";
import type { SyncState } from "@hims/shared";

/**
 * Provides the current sync state and actions to any component in the tree.
 * Pages use `last_synced_at` as a dependency to auto-refresh after sync.
 */
interface SyncContextValue extends SyncState {
  triggerSync: () => Promise<void>;
}

const SyncContext = createContext<SyncContextValue>({
  is_online: false,
  is_syncing: false,
  last_synced_at: null,
  pending_count: 0,
  failed_count: 0,
  triggerSync: async () => {},
});

export const SyncProvider = SyncContext.Provider;

export function useSyncState(): SyncContextValue {
  return useContext(SyncContext);
}
