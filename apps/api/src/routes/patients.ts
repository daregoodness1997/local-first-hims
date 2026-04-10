import { Router } from "express";
import prisma from "../lib/prisma.js";

const router = Router();

// List all patients
router.get("/", async (_req, res) => {
  const patients = await prisma.patient.findMany({
    orderBy: { createdAt: "desc" },
  });
  res.json(patients.map(toDto));
});

// Get single patient
router.get("/:id", async (req, res) => {
  const patient = await prisma.patient.findUnique({
    where: { id: req.params.id },
  });
  if (!patient) {
    res.status(404).json({ error: "Patient not found" });
    return;
  }
  res.json(toDto(patient));
});

// Create patient
router.post("/", async (req, res) => {
  const { name, age, gender, phone, address } = req.body;
  const patient = await prisma.patient.create({
    data: { name, age, gender, phone: phone ?? "", address: address ?? "" },
  });
  res.status(201).json(toDto(patient));
});

// Update patient
router.put("/:id", async (req, res) => {
  const { name, age, gender, phone, address } = req.body;
  const patient = await prisma.patient.update({
    where: { id: req.params.id },
    data: {
      ...(name !== undefined && { name }),
      ...(age !== undefined && { age }),
      ...(gender !== undefined && { gender }),
      ...(phone !== undefined && { phone }),
      ...(address !== undefined && { address }),
    },
  });
  res.json(toDto(patient));
});

// Delete patient
router.delete("/:id", async (req, res) => {
  await prisma.patient.delete({ where: { id: req.params.id } });
  res.status(204).end();
});

function toDto(p: {
  id: string;
  name: string;
  age: number;
  gender: string;
  phone: string;
  address: string;
  isDeleted: boolean;
  hlcTs: bigint;
  hlcCounter: number;
  hlcNode: string;
  updatedAt: Date;
  createdAt: Date;
}) {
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

export default router;
