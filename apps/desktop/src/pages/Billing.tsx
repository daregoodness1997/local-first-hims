import { useEffect, useState } from "react";
import { listBills, listPatients, createBill, markBillPaid as markBillPaidApi, getPatientOptionValue } from "../services/backend";
import { useSyncState } from "../hooks/useSyncState";
import type { Bill, Patient } from "@hims/shared";

function Billing() {
  const [bills, setBills] = useState<Bill[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [showForm, setShowForm] = useState(false);
  const { last_synced_at, triggerSync } = useSyncState();

  const loadBills = () => {
    listBills().then(setBills).catch(() => {});
  };

  useEffect(() => {
    loadBills();
    listPatients().then(setPatients).catch(() => {});
  }, [last_synced_at]);

  const markPaid = async (bill: Bill) => {
    await markBillPaidApi(bill);
    loadBills();
    triggerSync();
  };

  return (
    <div>
      <div className="page-header">
        <h1>Billing</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          + New Bill
        </button>
      </div>

      {showForm && (
        <BillForm
          patients={patients}
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            loadBills();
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
              <th>Description</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.server_id ?? b.id}>
                <td title={b.server_id ?? undefined}>{b.server_id ? b.server_id.slice(0, 8) : b.id}</td>
                <td>{b.patient_name ?? b.patient_id}</td>
                <td>{b.description}</td>
                <td>${b.amount.toFixed(2)}</td>
                <td>
                  <span style={{
                    padding: "0.2rem 0.6rem",
                    borderRadius: "12px",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    background: b.status === "Paid" ? "#dcfce7" : "#fee2e2",
                    color: b.status === "Paid" ? "#166534" : "#991b1b",
                  }}>
                    {b.status}
                  </span>
                </td>
                <td>{b.created_at}</td>
                <td>
                  {b.status === "Pending" && (
                    <button className="btn btn-outline" style={{ fontSize: "0.8rem" }} onClick={() => markPaid(b)}>
                      Mark Paid
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {bills.length === 0 && (
              <tr>
                <td colSpan={7} style={{ textAlign: "center", color: "var(--color-text-muted)" }}>
                  No bills created yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BillForm({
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
    description: "",
    amount: "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await createBill({
      patient_id: form.patient_id,
      description: form.description,
      amount: parseFloat(form.amount),
    });
    onSaved();
  };

  return (
    <div className="card" style={{ marginBottom: "1.5rem" }}>
      <h3 style={{ marginBottom: "1rem" }}>New Bill</h3>
      <form onSubmit={handleSubmit} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
        <select required value={form.patient_id} onChange={(e) => setForm({ ...form, patient_id: e.target.value })}>
          <option value="">Select Patient</option>
          {patients.map((p) => (
            <option key={p.id} value={getPatientOptionValue(p)}>{p.name}</option>
          ))}
        </select>
        <input placeholder="Amount" type="number" step="0.01" min="0" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <input placeholder="Description" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} style={{ gridColumn: "span 2" }} />
        <div style={{ gridColumn: "span 2", display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save Bill</button>
        </div>
      </form>
    </div>
  );
}

export default Billing;
