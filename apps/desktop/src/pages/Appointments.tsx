import { useEffect, useState } from "react";
import { listAppointments, listPatients, createAppointment, getPatientOptionValue } from "../services/backend";
import { useSyncState } from "../hooks/useSyncState";
import type { Appointment, Patient } from "@hims/shared";

function Appointments() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [showForm, setShowForm] = useState(false);
  const { last_synced_at, triggerSync } = useSyncState();

  const loadAppointments = () => {
    listAppointments().then(setAppointments).catch(() => {});
  };

  useEffect(() => {
    loadAppointments();
    listPatients().then(setPatients).catch(() => {});
  }, [last_synced_at]);

  return (
    <div>
      <div className="page-header">
        <h1>Appointments</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          + New Appointment
        </button>
      </div>

      {showForm && (
        <AppointmentForm
          patients={patients}
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            loadAppointments();
            triggerSync();
          }}
        />
      )}

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Patient</th>
              <th>Doctor</th>
              <th>Date & Time</th>
              <th>Status</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {appointments.map((a) => (
              <tr key={a.server_id ?? a.id}>
                <td title={a.server_id ?? undefined}>{a.server_id ? a.server_id.slice(0, 8) : a.id}</td>
                <td>{a.patient_name ?? a.patient_id}</td>
                <td>{a.doctor}</td>
                <td>{a.datetime}</td>
                <td>
                  <span style={{
                    padding: "0.2rem 0.6rem",
                    borderRadius: "12px",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    background: a.status === "Completed" ? "#dcfce7" : a.status === "Cancelled" ? "#fee2e2" : "#fef3c7",
                    color: a.status === "Completed" ? "#166534" : a.status === "Cancelled" ? "#991b1b" : "#92400e",
                  }}>
                    {a.status}
                  </span>
                </td>
                <td>{a.notes}</td>
              </tr>
            ))}
            {appointments.length === 0 && (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
                  No appointments scheduled.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AppointmentForm({
  patients,
  onClose,
  onSaved,
}: {
  patients: Patient[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    patient_id: "",
    doctor: "",
    datetime: "",
    notes: "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await createAppointment({
      patient_id: form.patient_id,
      doctor: form.doctor,
      datetime: form.datetime,
      notes: form.notes,
    });
    onSaved();
  };

  return (
    <div className="card" style={{ marginBottom: "1.5rem" }}>
      <h3 style={{ marginBottom: "1rem" }}>New Appointment</h3>
      <form onSubmit={handleSubmit} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
        <select required value={form.patient_id} onChange={(e) => setForm({ ...form, patient_id: e.target.value })}>
          <option value="">Select Patient</option>
          {patients.map((p) => (
            <option key={p.id} value={getPatientOptionValue(p)}>{p.name}</option>
          ))}
        </select>
        <input placeholder="Doctor Name" required value={form.doctor} onChange={(e) => setForm({ ...form, doctor: e.target.value })} />
        <input type="datetime-local" required value={form.datetime} onChange={(e) => setForm({ ...form, datetime: e.target.value })} />
        <input placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        <div style={{ gridColumn: "span 2", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save Appointment</button>
        </div>
      </form>
    </div>
  );
}

export default Appointments;
