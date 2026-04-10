import type { SyncState } from "@hims/shared";
import "../styles/sync-bar.css";

interface SyncStatusBarProps {
  syncState: SyncState;
  onSync: () => void;
  onRetryFailed: () => void;
}

function SyncStatusBar({ syncState, onSync, onRetryFailed }: SyncStatusBarProps) {
  const indicatorClass = syncState.is_syncing
    ? "syncing"
    : syncState.is_online
      ? "online"
      : "offline";

  const statusText = syncState.is_syncing
    ? "Syncing…"
    : syncState.is_online
      ? "Online"
      : "Offline";

  return (
    <div className="sync-bar">
      <span className={`sync-indicator ${indicatorClass}`} />
      <span>{statusText}</span>

      {syncState.pending_count > 0 && (
        <span className="sync-badge pending">{syncState.pending_count} pending</span>
      )}

      {syncState.failed_count > 0 && (
        <span className="sync-badge failed">
          {syncState.failed_count} failed
          <button onClick={onRetryFailed} style={{ marginLeft: "0.3rem" }}>
            retry
          </button>
        </span>
      )}

      {syncState.last_synced_at && (
        <span style={{ marginLeft: "auto" }}>
          Last sync: {new Date(syncState.last_synced_at).toLocaleTimeString()}
        </span>
      )}

      {syncState.is_online && !syncState.is_syncing && (
        <button onClick={onSync}>Sync now</button>
      )}
    </div>
  );
}

export default SyncStatusBar;
