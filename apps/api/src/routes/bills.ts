import { Router } from "express";
import prisma from "../lib/prisma.js";

const router = Router();

// List all bills
router.get("/", async (_req, res) => {
  const bills = await prisma.bill.findMany({
    include: { patient: true },
    orderBy: { createdAt: "desc" },
  });
  res.json(bills.map(toDto));
});

// Get single bill
router.get("/:id", async (req, res) => {
  const bill = await prisma.bill.findUnique({
    where: { id: req.params.id },
    include: { patient: true },
  });
  if (!bill) {
    res.status(404).json({ error: "Bill not found" });
    return;
  }
  res.json(toDto(bill));
});

// Create bill
router.post("/", async (req, res) => {
  const { patient_id, description, amount } = req.body;
  const bill = await prisma.bill.create({
    data: {
      patientId: patient_id,
      description,
      amount,
    },
    include: { patient: true },
  });
  res.status(201).json(toDto(bill));
});

// Update bill
router.put("/:id", async (req, res) => {
  const { patient_id, description, amount, status } = req.body;
  const bill = await prisma.bill.update({
    where: { id: req.params.id },
    data: {
      ...(patient_id !== undefined && { patientId: patient_id }),
      ...(description !== undefined && { description }),
      ...(amount !== undefined && { amount }),
      ...(status !== undefined && { status }),
    },
    include: { patient: true },
  });
  res.json(toDto(bill));
});

// Delete bill
router.delete("/:id", async (req, res) => {
  await prisma.bill.delete({ where: { id: req.params.id } });
  res.status(204).end();
});

function toDto(b: {
  id: string;
  patientId: string;
  patient: { name: string };
  description: string;
  amount: number;
  status: string;
  updatedAt: Date;
  createdAt: Date;
}) {
  return {
    id: 0,
    server_id: b.id,
    patient_id: 0,
    patient_server_id: b.patientId,
    patient_name: b.patient.name,
    description: b.description,
    amount: b.amount,
    status: b.status,
    updated_at: b.updatedAt.toISOString(),
    created_at: b.createdAt.toISOString(),
  };
}

export default router;
