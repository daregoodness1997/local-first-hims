import { Router } from "express";
import prisma from "../lib/prisma.js";

const router = Router();

router.get("/stats", async (_req, res) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString().slice(0, 10);

  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

  const [totalPatients, todaysAppointments, pendingBills, paidThisMonth] =
    await Promise.all([
      prisma.patient.count(),
      prisma.appointment.count({
        where: { datetime: { startsWith: todayStr } },
      }),
      prisma.bill.count({ where: { status: "Pending" } }),
      prisma.bill.aggregate({
        _sum: { amount: true },
        where: { status: "Paid", updatedAt: { gte: firstOfMonth } },
      }),
    ]);

  res.json({
    total_patients: totalPatients,
    todays_appointments: todaysAppointments,
    pending_bills: pendingBills,
    monthly_revenue: paidThisMonth._sum.amount ?? 0,
  });
});

export default router;
