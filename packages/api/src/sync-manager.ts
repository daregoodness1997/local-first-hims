import type { SyncState } from "@hims/shared";
import { ApiClient } from "./client";
import { NetworkMonitor } from "./network-monitor";
import { SyncEngine, type SyncEngineCallbacks } from "./sync-engine";

type SyncStateListener = (state: SyncState) => void;

/**
 * SyncManager orchestrates the full offline/online lifecycle:
 * - Monitors network connectivity
 * - Triggers sync when coming online
 * - Runs periodic sync while online
 * - Provides observable sync state for the UI
 */
export class SyncManager {
  private engine: SyncEngine;
  private network: NetworkMonitor;
  private client: ApiClient;
  private listeners = new Set<SyncStateListener>();
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private syncIntervalMs: number;
  private lastState: SyncState = {
    is_online: false,
    is_syncing: false,
    last_synced_at: null,
    pending_count: 0,
    failed_count: 0,
  };

  constructor(opts: {
    client: ApiClient;
    callbacks: SyncEngineCallbacks;
    syncIntervalMs?: number;
    pingUrl?: string;
  }) {
    this.client = opts.client;
    this.engine = new SyncEngine(opts.callbacks);
    this.network = new NetworkMonitor();
    this.syncIntervalMs = opts.syncIntervalMs ?? 60_000;

    // React to connectivity changes
    this.network.onChange((online) => {
      this.updateState({ is_online: online });
      if (online) {
        this.triggerSync();
      } else {
        this.stopAutoSync();
      }
    });
  }

  /** Start monitoring and auto-syncing. */
  start(): void {
    const baseUrl = (this.client as unknown as { baseUrl: string }).baseUrl;
    this.network.start(`${baseUrl}/health`);
    this.updateState({ is_online: this.network.isOnline });

    if (this.network.isOnline) {
      this.triggerSync();
    }
  }

  /** Stop everything. */
  stop(): void {
    this.network.stop();
    this.stopAutoSync();
  }

  /** Manual sync trigger. */
  async triggerSync(): Promise<SyncState> {
    if (this.engine.isSyncing || !this.network.isOnline) {
      return this.lastState;
    }

    this.updateState({ is_syncing: true });

    try {
      const state = await this.engine.sync();
      this.updateState({
        ...state,
        is_online: this.network.isOnline,
        is_syncing: false,
      });
    } catch {
      this.updateState({ is_syncing: false });
    }

    // Start periodic sync after first successful sync
    this.startAutoSync();

    return this.lastState;
  }

  /** Manually refresh the sync state counts (e.g., after a local write). */
  async refreshState(): Promise<SyncState> {
    const state = await this.engine.getState();
    this.updateState({
      ...state,
      is_online: this.network.isOnline,
    });
    return this.lastState;
  }

  /** Subscribe to state changes. Returns unsubscribe function. */
  onStateChange(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    // Immediately emit current state
    listener(this.lastState);
    return () => this.listeners.delete(listener);
  }

  getState(): SyncState {
    return this.lastState;
  }

  private updateState(partial: Partial<SyncState>): void {
    this.lastState = { ...this.lastState, ...partial };
    this.listeners.forEach((fn) => fn(this.lastState));
  }

  private startAutoSync(): void {
    if (this.intervalId) return;
    this.intervalId = setInterval(() => {
      if (this.network.isOnline) {
        this.triggerSync();
      }
    }, this.syncIntervalMs);
  }

  private stopAutoSync(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
