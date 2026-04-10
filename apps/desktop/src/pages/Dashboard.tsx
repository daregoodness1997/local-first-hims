import { useEffect, useState } from "react";
import { getDashboardStats } from "../services/backend";
import { useSyncState } from "../hooks/useSyncState";
import type { DashboardStats } from "@hims/shared";

function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState("");
  const { last_synced_at } = useSyncState();

  useEffect(() => {
    getDashboardStats()
      .then(setStats)
      .catch(() => setError("Failed to load dashboard stats."));
  }, [last_synced_at]);

  return (
    <div>
      <div className="page-header">
        <h1>Dashboard</h1>
      </div>
      {error && <div className="card" style={{ color: "#991b1b", background: "#fee2e2" }}>{error}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "1rem" }}>
        <StatCard label="Total Patients" value={stats?.total_patients ?? "—"} />
        <StatCard label="Today's Appointments" value={stats?.todays_appointments ?? "—"} />
        <StatCard label="Pending Bills" value={stats?.pending_bills ?? "—"} />
        <StatCard label="Revenue (Month)" value={stats?.monthly_revenue != null ? `$${stats.monthly_revenue.toFixed(2)}` : "—"} />
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="card">
      <div style={{ fontSize: "0.85rem", color: "var(--color-text-muted)", marginBottom: "0.5rem" }}>{label}</div>
      <div style={{ fontSize: "1.75rem", fontWeight: 700 }}>{value}</div>
    </div>
  );
}

export default Dashboard;
