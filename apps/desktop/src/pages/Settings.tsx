import { retryFailedSync } from "../services/backend";

function Settings() {
  const handleRetryFailed = async () => {
    const count = await retryFailedSync();
    alert(`Re-queued ${count} failed entries for sync.`);
  };

  return (
    <div>
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      <div className="card" style={{ marginBottom: "1.5rem" }}>
        <h3 style={{ marginBottom: "1rem" }}>Sync Actions</h3>
        <button className="btn btn-outline" onClick={handleRetryFailed}>
          Retry Failed Sync Entries
        </button>
      </div>

      <div className="card">
        <h3 style={{ marginBottom: "1rem" }}>Application Info</h3>
        <p><strong>App:</strong> HIMS - Hospital Information Management System</p>
        <p><strong>Version:</strong> 0.1.0</p>
        <p><strong>Database:</strong> SQLite (local, offline-first)</p>
        <p><strong>Sync:</strong> Automatic sync with the local API server</p>
        <p style={{ marginTop: "1rem", color: "var(--color-text-muted)" }}>
          All data is stored locally on this device. Changes sync automatically
          with the local API server when it is running.
        </p>
      </div>
    </div>
  );
}

export default Settings;
