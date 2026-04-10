type Listener = (online: boolean) => void;

export class NetworkMonitor {
  private listeners = new Set<Listener>();
  private _isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  private pollingInterval: ReturnType<typeof setInterval> | null = null;
  private pingUrl: string | null = null;

  get isOnline(): boolean {
    return this._isOnline;
  }

  /**
   * Start monitoring. Uses browser events + optional server ping.
   * @param pingUrl If provided, periodically pings this URL for true connectivity.
   * @param pingIntervalMs How often to ping (default 30s).
   */
  start(pingUrl?: string, pingIntervalMs = 10_000): void {
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleOnline);
      window.addEventListener("offline", this.handleOffline);
    }

    if (pingUrl) {
      this.pingUrl = pingUrl;
      this.pollingInterval = setInterval(() => this.checkConnectivity(), pingIntervalMs);
      this.checkConnectivity();
    }
  }

  stop(): void {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
      window.removeEventListener("offline", this.handleOffline);
    }
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private handleOnline = (): void => {
    // Browser says we're online — verify with a real server ping
    if (this.pingUrl) {
      this.checkConnectivity();
    } else {
      this.setOnline(true);
    }
  };

  private handleOffline = (): void => {
    this.setOnline(false);
  };

  private setOnline(value: boolean): void {
    if (this._isOnline !== value) {
      this._isOnline = value;
      this.listeners.forEach((fn) => fn(value));
    }
  }

  private async checkConnectivity(): Promise<void> {
    if (!this.pingUrl) return;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5_000);
      const res = await globalThis.fetch(this.pingUrl, {
        method: "HEAD",
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      this.setOnline(res.ok);
    } catch {
      this.setOnline(false);
    }
  }
}
