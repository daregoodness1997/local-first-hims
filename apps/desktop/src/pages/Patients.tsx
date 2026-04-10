import { useEffect, useState } from "react";
import { listPatients, createPatient, deletePatient } from "../services/backend";
import { useSyncState } from "../hooks/useSyncState";
import type { Patient } from "@hims/shared";

function Patients() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const { last_synced_at, triggerSync } = useSyncState();

  const loadPatients = () => {
    listPatients().then(setPatients).catch(() => {});
  };

  useEffect(() => {
    loadPatients();
  }, [last_synced_at]);

  const handleDelete = async (id: number) => {
    await deletePatient(id);
    setConfirmDeleteId(null);
    loadPatients();
    triggerSync();
  };

  return (
    <div>
      <div className="page-header">
        <h1>Patients</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          + Add Patient
        </button>
      </div>

      {showForm && (
        <PatientForm
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            loadPatients();
            triggerSync();
          }}
        />
      )}

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Name</th>
              <th>Age</th>
              <th>Gender</th>
              <th>Phone</th>
              <th>Registered</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {patients.map((p) => (
              <tr key={p.server_id ?? p.id}>
                <td title={p.server_id ?? undefined}>{p.server_id ? p.server_id.slice(0, 8) : p.id}</td>
                <td>{p.name}</td>
                <td>{p.age}</td>
                <td>{p.gender}</td>
                <td>{p.phone}</td>
                <td>{p.created_at}</td>
                <td>
                  {confirmDeleteId === p.id ? (
                    <span style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
                      <span style={{ fontSize: "0.85rem" }}>Sure?</span>
                      <button className="btn btn-primary" style={{ padding: "0.15rem 0.5rem", fontSize: "0.85rem" }} onClick={() => handleDelete(p.id)}>Yes</button>
                      <button className="btn btn-outline" style={{ padding: "0.15rem 0.5rem", fontSize: "0.85rem" }} onClick={() => setConfirmDeleteId(null)}>No</button>
                    </span>
                  ) : (
                    <button className="btn btn-outline" onClick={() => setConfirmDeleteId(p.id)}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
            {patients.length === 0 && (
              <tr>
                <td colSpan={7} style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
                  No patients registered yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PatientForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: "", age: "", gender: "Male", phone: "", address: "" });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await createPatient({
      name: form.name,
      age: parseInt(form.age, 10),
      gender: form.gender,
      phone: form.phone,
      address: form.address,
    });
    onSaved();
  };

  return (
    <div className="card" style={{ marginBottom: "1.5rem" }}>
      <h3 style={{ marginBottom: "1rem" }}>New Patient</h3>
      <form onSubmit={handleSubmit} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
        <input placeholder="Full Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input placeholder="Age" type="number" required min={0} max={200} value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} />
        <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
          <option>Male</option>
          <option>Female</option>
          <option>Other</option>
        </select>
        <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <input placeholder="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} style={{ gridColumn: "span 2" }} />
        <div style={{ gridColumn: "span 2", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save Patient</button>
        </div>
      </form>
    </div>
  );
}

export default Patients;
