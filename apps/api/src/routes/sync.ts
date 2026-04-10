import { Router } from "express";
import prisma from "../lib/prisma.js";
import type {
  SyncPushRequest,
  SyncPushResponse,
  SyncPullResponse,
  SyncRecordState,
} from "@hims/shared";
import { hlcCompare, type HLC } from "@hims/shared";

const router = Router();

/**
 * POST /api/sync/push
 * State-based CRDT sync: receives full record states with HLC timestamps.
 * Merges using LWW-Register CRDT (higher HLC wins). Returns the merged
 * result so the client can converge.
 */
router.post("/push", async (req, res) => {
  const body = req.body as SyncPushRequest;
  const { changes, device_id } = body;

  const userId = (req as any).userId as string;
  await prisma.syncDevice.upsert({
    where: { id: device_id },
    update: { lastSeenAt: new Date(), lastPushedAt: new Date() },
    create: { id: device_id, userId },
  });

  // Merge patients first (appointments/bills depend on them)
  const mergedPatients = [];
  for (const rec of changes.patients) {
    const merged = await mergePatient(rec);
    mergedPatients.push(merged);
  }

  const mergedAppointments = [];
  for (const rec of changes.appointments) {
    const merged = await mergeAppointment(rec);
    mergedAppointments.push(merged);
  }

  const mergedBills = [];
  for (const rec of changes.bills) {
    const merged = await mergeBill(rec);
    mergedBills.push(merged);
  }

  const response: SyncPushResponse = {
    merged: {
      patients: mergedPatients,
      appointments: mergedAppointments,
      bills: mergedBills,
    },
  };
  res.json(response);
});

/**
 * GET /api/sync/pull?since=<ISO timestamp>
 * Returns all records updated after `since`. If no `since`, returns everything.
 * Includes HLC data for CRDT merge on the client.
 */
router.get("/pull", async (req, res) => {
  const since = req.query.since as string | undefined;
  const sinceDate = since ? new Date(since) : new Date(0);

  const [patients, appointments, bills] = await Promise.all([
    prisma.patient.findMany({
      where: { updatedAt: { gt: sinceDate } },
      orderBy: { updatedAt: "asc" },
    }),
    prisma.appointment.findMany({
      where: { updatedAt: { gt: sinceDate } },
      include: { patient: true },
      orderBy: { updatedAt: "asc" },
    }),
    prisma.bill.findMany({
      where: { updatedAt: { gt: sinceDate } },
      include: { patient: true },
      orderBy: { updatedAt: "asc" },
    }),
  ]);

  const response: SyncPullResponse = {
    patients: patients.map((p) => ({
      id: p.id,
      name: p.name,
      age: p.age,
      gender: p.gender,
      phone: p.phone,
      address: p.address,
      is_deleted: p.isDeleted,
      hlc_ts: Number(p.hlcTs),
      hlc_counter: p.hlcCounter,
      hlc_node: p.hlcNode,
      updated_at: p.updatedAt.toISOString(),
      created_at: p.createdAt.toISOString(),
    })),
    appointments: appointments.map((a) => ({
      id: a.id,
      patient_id: a.patientId,
      patient_name: a.patient.name,
      doctor: a.doctor,
      datetime: a.datetime,
      status: a.status,
      notes: a.notes,
      is_deleted: a.isDeleted,
      hlc_ts: Number(a.hlcTs),
      hlc_counter: a.hlcCounter,
      hlc_node: a.hlcNode,
      updated_at: a.updatedAt.toISOString(),
      created_at: a.createdAt.toISOString(),
    })),
    bills: bills.map((b) => ({
      id: b.id,
      patient_id: b.patientId,
      patient_name: b.patient.name,
      description: b.description,
      amount: b.amount,
      status: b.status,
      is_deleted: b.isDeleted,
      hlc_ts: Number(b.hlcTs),
      hlc_counter: b.hlcCounter,
      hlc_node: b.hlcNode,
      updated_at: b.updatedAt.toISOString(),
      created_at: b.createdAt.toISOString(),
    })),
    server_time: new Date().toISOString(),
  };

  res.json(response);
});

// ── CRDT merge helpers ───────────────────────────────────

async function mergePatient(rec: SyncRecordState) {
  const incoming: HLC = { ts: rec.hlc_ts, counter: rec.hlc_counter, node: rec.hlc_node };
  const data = rec.data;

  const existing = await prisma.patient.findUnique({ where: { id: rec.id } });

  if (!existing) {
    // New record — insert it
    const created = await prisma.patient.create({
      data: {
        id: rec.id,
        name: data.name as string,
        age: data.age as number,
        gender: data.gender as string,
        phone: (data.phone as string) ?? "",
        address: (data.address as string) ?? "",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
    });
    return toPatientDto(created);
  }

  const local: HLC = { ts: Number(existing.hlcTs), counter: existing.hlcCounter, node: existing.hlcNode };

  if (hlcCompare(incoming, local) > 0) {
    // Incoming wins — update
    const updated = await prisma.patient.update({
      where: { id: rec.id },
      data: {
        name: data.name as string,
        age: data.age as number,
        gender: data.gender as string,
        phone: (data.phone as string) ?? "",
        address: (data.address as string) ?? "",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
    });
    return toPatientDto(updated);
  }

  // Local wins — return existing
  return toPatientDto(existing);
}

async function mergeAppointment(rec: SyncRecordState) {
  const incoming: HLC = { ts: rec.hlc_ts, counter: rec.hlc_counter, node: rec.hlc_node };
  const data = rec.data;

  const existing = await prisma.appointment.findUnique({ where: { id: rec.id } });

  if (!existing) {
    const created = await prisma.appointment.create({
      data: {
        id: rec.id,
        patientId: data.patient_id as string,
        doctor: data.doctor as string,
        datetime: data.datetime as string,
        status: (data.status as string) ?? "Scheduled",
        notes: (data.notes as string) ?? "",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
      include: { patient: true },
    });
    return toAppointmentDto(created);
  }

  const local: HLC = { ts: Number(existing.hlcTs), counter: existing.hlcCounter, node: existing.hlcNode };

  if (hlcCompare(incoming, local) > 0) {
    const updated = await prisma.appointment.update({
      where: { id: rec.id },
      data: {
        patientId: data.patient_id as string,
        doctor: data.doctor as string,
        datetime: data.datetime as string,
        status: (data.status as string) ?? "Scheduled",
        notes: (data.notes as string) ?? "",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
      include: { patient: true },
    });
    return toAppointmentDto(updated);
  }

  const withPatient = await prisma.appointment.findUnique({ where: { id: rec.id }, include: { patient: true } });
  return toAppointmentDto(withPatient!);
}

async function mergeBill(rec: SyncRecordState) {
  const incoming: HLC = { ts: rec.hlc_ts, counter: rec.hlc_counter, node: rec.hlc_node };
  const data = rec.data;

  const existing = await prisma.bill.findUnique({ where: { id: rec.id } });

  if (!existing) {
    const created = await prisma.bill.create({
      data: {
        id: rec.id,
        patientId: data.patient_id as string,
        description: data.description as string,
        amount: data.amount as number,
        status: (data.status as string) ?? "Pending",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
      include: { patient: true },
    });
    return toBillDto(created);
  }

  const local: HLC = { ts: Number(existing.hlcTs), counter: existing.hlcCounter, node: existing.hlcNode };

  if (hlcCompare(incoming, local) > 0) {
    const updated = await prisma.bill.update({
      where: { id: rec.id },
      data: {
        patientId: data.patient_id as string,
        description: data.description as string,
        amount: data.amount as number,
        status: (data.status as string) ?? "Pending",
        isDeleted: rec.is_deleted,
        hlcTs: BigInt(rec.hlc_ts),
        hlcCounter: rec.hlc_counter,
        hlcNode: rec.hlc_node,
      },
      include: { patient: true },
    });
    return toBillDto(updated);
  }

  const withPatient = await prisma.bill.findUnique({ where: { id: rec.id }, include: { patient: true } });
  return toBillDto(withPatient!);
}

// ── DTO helpers ──────────────────────────────────────────

function toPatientDto(p: { id: string; name: string; age: number; gender: string; phone: string; address: string; isDeleted: boolean; hlcTs: bigint; hlcCounter: number; hlcNode: string; updatedAt: Date; createdAt: Date }) {
  return {
    id: p.id,
    name: p.name,
    age: p.age,
    gender: p.gender,
    phone: p.phone,
    address: p.address,
    is_deleted: p.isDeleted,
    hlc_ts: Number(p.hlcTs),
    hlc_counter: p.hlcCounter,
    hlc_node: p.hlcNode,
    updated_at: p.updatedAt.toISOString(),
    created_at: p.createdAt.toISOString(),
  };
}

function toAppointmentDto(a: { id: string; patientId: string; patient: { name: string }; doctor: string; datetime: string; status: string; notes: string; isDeleted: boolean; hlcTs: bigint; hlcCounter: number; hlcNode: string; updatedAt: Date; createdAt: Date }) {
  return {
    id: a.id,
    patient_id: a.patientId,
    patient_name: a.patient.name,
    doctor: a.doctor,
    datetime: a.datetime,
    status: a.status,
    notes: a.notes,
    is_deleted: a.isDeleted,
    hlc_ts: Number(a.hlcTs),
    hlc_counter: a.hlcCounter,
    hlc_node: a.hlcNode,
    updated_at: a.updatedAt.toISOString(),
    created_at: a.createdAt.toISOString(),
  };
}

function toBillDto(b: { id: string; patientId: string; patient: { name: string }; description: string; amount: number; status: string; isDeleted: boolean; hlcTs: bigint; hlcCounter: number; hlcNode: string; updatedAt: Date; createdAt: Date }) {
  return {
    id: b.id,
    patient_id: b.patientId,
    patient_name: b.patient.name,
    description: b.description,
    amount: b.amount,
    status: b.status,
    is_deleted: b.isDeleted,
    hlc_ts: Number(b.hlcTs),
    hlc_counter: b.hlcCounter,
    hlc_node: b.hlcNode,
    updated_at: b.updatedAt.toISOString(),
    created_at: b.createdAt.toISOString(),
  };
}

export default router;
