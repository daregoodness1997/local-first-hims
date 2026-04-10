import express from "express";
import cors from "cors";
import { requireAuth, requireAdmin } from "./lib/auth.js";
import authRoutes from "./routes/auth.js";
import patientRoutes from "./routes/patients.js";
import appointmentRoutes from "./routes/appointments.js";
import billRoutes from "./routes/bills.js";
import syncRoutes from "./routes/sync.js";
import dashboardRoutes from "./routes/dashboard.js";

const app = express();

app.use(cors());
app.use(express.json());

// ── Public routes ────────────────────────────────────────

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Auth: login, signup, seed are public; register + me use per-route auth
app.use("/api/auth", authRoutes);

// ── Protected routes (require auth) ─────────────────────

app.use("/api/patients", requireAuth, patientRoutes);
app.use("/api/appointments", requireAuth, appointmentRoutes);
app.use("/api/bills", requireAuth, billRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/sync", requireAuth, syncRoutes);

const PORT = parseInt(process.env.PORT || "3000", 10);

app.listen(PORT, () => {
  console.log(`HIMS API server running on http://localhost:${PORT}`);
});

export default app;
