import { Router } from "express";
import prisma from "../lib/prisma.js";

const router = Router();

// List all appointments
router.get("/", async (_req, res) => {
  const appointments = await prisma.appointment.findMany({
    include: { patient: true },
    orderBy: { datetime: "desc" },
  });
  res.json(appointments.map(toDto));
});

// Get single appointment
router.get("/:id", async (req, res) => {
  const appt = await prisma.appointment.findUnique({
    where: { id: req.params.id },
    include: { patient: true },
  });
  if (!appt) {
    res.status(404).json({ error: "Appointment not found" });
    return;
  }
  res.json(toDto(appt));
});

// Create appointment
router.post("/", async (req, res) => {
  const { patient_id, doctor, datetime, notes } = req.body;
  const appt = await prisma.appointment.create({
    data: {
      patientId: patient_id,
      doctor,
      datetime,
      notes: notes ?? "",
    },
    include: { patient: true },
  });
  res.status(201).json(toDto(appt));
});

// Update appointment
router.put("/:id", async (req, res) => {
  const { patient_id, doctor, datetime, status, notes } = req.body;
  const appt = await prisma.appointment.update({
    where: { id: req.params.id },
    data: {
      ...(patient_id !== undefined && { patientId: patient_id }),
      ...(doctor !== undefined && { doctor }),
      ...(datetime !== undefined && { datetime }),
      ...(status !== undefined && { status }),
      ...(notes !== undefined && { notes }),
    },
    include: { patient: true },
  });
  res.json(toDto(appt));
});

// Delete appointment
router.delete("/:id", async (req, res) => {
  await prisma.appointment.delete({ where: { id: req.params.id } });
  res.status(204).end();
});

function toDto(a: {
  id: string;
  patientId: string;
  patient: { name: string };
  doctor: string;
  datetime: string;
  status: string;
  notes: string;
  isDeleted: boolean;
  hlcTs: bigint;
  hlcCounter: number;
  hlcNode: string;
  updatedAt: Date;
  createdAt: Date;
}) {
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

export default router;
