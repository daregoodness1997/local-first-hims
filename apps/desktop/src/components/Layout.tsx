import { useEffect, useRef } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { LayoutDashboard, Users, CalendarDays, Receipt, Settings, LogOut } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useSyncManager } from "../hooks/useSyncManager";
import { SyncProvider } from "../hooks/useSyncState";
import { useToast } from "./Toast";
import SyncStatusBar from "./SyncStatusBar";
import "../styles/layout.css";

const ICON_SIZE = 18;

const navItems = [
  { to: "/", label: "Dashboard", icon: <LayoutDashboard size={ICON_SIZE} /> },
  { to: "/patients", label: "Patients", icon: <Users size={ICON_SIZE} /> },
  { to: "/appointments", label: "Appointments", icon: <CalendarDays size={ICON_SIZE} /> },
  { to: "/billing", label: "Billing", icon: <Receipt size={ICON_SIZE} /> },
  { to: "/settings", label: "Settings", icon: <Settings size={ICON_SIZE} /> },
];

const API_SERVER_URL = "http://localhost:3000";

function Layout() {
  const { user, token, logout } = useAuth();
  const { syncState, triggerSync, retryFailed } = useSyncManager(API_SERVER_URL, token);
  const { showToast } = useToast();
  const prevOnline = useRef<boolean | null>(null);
  const prevSyncing = useRef(false);

  // Detect offline ↔ online transitions and sync completion
  useEffect(() => {
    const wasOnline = prevOnline.current;
    const wasSyncing = prevSyncing.current;

    // Went offline
    if (wasOnline === true && !syncState.is_online) {
      showToast("You are offline. Changes will be saved locally.", "warning");
    }

    // Came back online
    if (wasOnline === false && syncState.is_online) {
      showToast("Back online — syncing...", "info");
    }

    // Sync just finished after reconnect
    if (wasSyncing && !syncState.is_syncing && syncState.is_online) {
      showToast("Sync complete", "success");
    }

    prevOnline.current = syncState.is_online;
    prevSyncing.current = syncState.is_syncing;
  }, [syncState.is_online, syncState.is_syncing, showToast]);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-header">
          <h2>HIMS</h2>
          <span>Offline Hospital System</span>
        </div>
        <nav className="sidebar-nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) => (isActive ? "active" : "")}
            >
              {item.icon}
              {item.label}
            </NavLink>
          ))}
        </nav>
        <SyncStatusBar
          syncState={syncState}
          onSync={triggerSync}
          onRetryFailed={retryFailed}
        />
        <div className="sidebar-user">
          <div className="sidebar-user-info">
            <span className="sidebar-user-name">{user?.full_name}</span>
            <span className="sidebar-user-role">{user?.role}</span>
          </div>
          <button className="sidebar-logout" onClick={logout} title="Sign Out">
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className="main-content">
        <SyncProvider value={{ ...syncState, triggerSync }}>
          <Outlet />
        </SyncProvider>
      </main>
    </div>
  );
}

export default Layout;
