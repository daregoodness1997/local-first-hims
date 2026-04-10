import { Router } from "express";
import prisma from "../lib/prisma.js";
import type {
  SyncPushRequest,
  SyncPushEntry,
  SyncPushResponse,
  SyncPushResultItem,
  SyncPushErrorItem,
  SyncPullResponse,
  SyncEntityType,
} from "@hims/shared";

const router = Router();

/**
 * POST /api/sync/push
 * Receives batched changes from a desktop client and applies them to Postgres.
 * - Idempotent: each entry has an idempotency_key. If already processed, returns
 *   the previously stored result without re-applying.
 * - Conflict resolution (LWW): for updates, compares client updated_at against
 *   server updated_at. If the server record is newer, the update is rejected
 *   with a "conflict" error so the client can pull the latest version.
 */
router.post("/push", async (req, res) => {
  const body = req.body as SyncPushRequest;
  const { entries, device_id } = body;

  const userId = (req as any).userId as string;
  await prisma.syncDevice.upsert({
    where: { id: device_id },
    update: { lastSeenAt: new Date(), lastPushedAt: new Date() },
    create: { id: device_id, userId },
  });

  const synced: SyncPushResultItem[] = [];
  const errors: SyncPushErrorItem[] = [];

  // Sort entries so patients are processed first (appointments & bills depend on them).
  const entityOrder: Record<string, number> = { patient: 0, appointment: 1, bill: 2 };
  const sortedEntries = [...entries].sort(
    (a, b) => (entityOrder[a.entity_type] ?? 9) - (entityOrder[b.entity_type] ?? 9),
  );

  // Map local patient IDs → server UUIDs so appointments/bills created in the
  // same batch can reference a patient that was just synced.
  const localPatientIdToServerId = new Map<number, string>();

  for (const entry of sortedEntries) {
    try {
      // ── Idempotency check ──────────────────────────
      const existing = await prisma.syncLog.findUnique({
        where: { idempotencyKey: entry.idempotency_key },
      });
      if (existing) {
        // Already processed — return the stored result with the current entry's local_id
        const entryLocalId = ((entry as Record<string, unknown>)._localId as number) ?? existing.localId;
        synced.push({
          entity_type: existing.entityType as SyncEntityType,
          local_id: entryLocalId,
          server_id: existing.serverId,
        });
        // Still record the mapping for later entries in this batch
        if (existing.entityType === "patient") {
          const data = entry.payload as Record<string, unknown>;
          const localEntityId = data._local_entity_id as number | undefined;
          if (localEntityId != null) {
            localPatientIdToServerId.set(localEntityId, existing.serverId);
          }
        }
        continue;
      }

      // ── Resolve patient ID for appointments/bills ──
      if (
        (entry.entity_type === "appointment" || entry.entity_type === "bill") &&
        entry.operation === "create"
      ) {
        const data = entry.payload as Record<string, unknown>;
        if (!data.patient_server_id) {
          const localPatientId = data.patient_id as number;
          const resolved = localPatientIdToServerId.get(localPatientId);
          if (resolved) {
            data.patient_server_id = resolved;
          } else {
            throw new Error(
              `Cannot resolve patient: local patient_id ${localPatientId} has no server_id yet`,
            );
          }
        }
      }

      // ── Apply the change ───────────────────────────
      const result = await applySyncEntry(entry);

      // Track patient local→server mapping for the rest of the batch
      if (entry.entity_type === "patient" && entry.operation === "create") {
        const data = entry.payload as Record<string, unknown>;
        const localEntityId = data._local_entity_id as number | undefined;
        if (localEntityId != null) {
          localPatientIdToServerId.set(localEntityId, result.server_id);
        }
      }

      // ── Record in sync log for future idempotency ──
      await prisma.syncLog.create({
        data: {
          idempotencyKey: entry.idempotency_key,
          entityType: entry.entity_type,
          localId: result.local_id,
          serverId: result.server_id,
          deviceId: device_id,
        },
      });

      synced.push(result);
    } catch (err) {
      errors.push({
        entity_type: entry.entity_type,
        local_id: ((entry as Record<string, unknown>)._localId as number) ?? 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const response: SyncPushResponse = { synced, errors };
  res.json(response);
});

/**
 * GET /api/sync/pull?since=<ISO timestamp>
 * Returns all records updated after `since`. If no `since`, returns everything.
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
      id: 0,
      server_id: p.id,
      name: p.name,
      age: p.age,
      gender: p.gender,
      phone: p.phone,
      address: p.address,
      updated_at: p.updatedAt.toISOString(),
      created_at: p.createdAt.toISOString(),
    })),
    appointments: appointments.map((a) => ({
      id: 0,
      server_id: a.id,
      patient_id: 0,
      patient_server_id: a.patientId,
      patient_name: a.patient.name,
      doctor: a.doctor,
      datetime: a.datetime,
      status: a.status as "Scheduled" | "Completed" | "Cancelled",
      notes: a.notes,
      updated_at: a.updatedAt.toISOString(),
      created_at: a.createdAt.toISOString(),
    })),
    bills: bills.map((b) => ({
      id: 0,
      server_id: b.id,
      patient_id: 0,
      patient_server_id: b.patientId,
      patient_name: b.patient.name,
      description: b.description,
      amount: b.amount,
      status: b.status as "Pending" | "Paid",
      updated_at: b.updatedAt.toISOString(),
      created_at: b.createdAt.toISOString(),
    })),
    server_time: new Date().toISOString(),
  };

  res.json(response);
});

// ── Apply a single sync entry ────────────────────────────

async function applySyncEntry(entry: SyncPushEntry): Promise<SyncPushResultItem> {
  const { entity_type, operation, payload } = entry;
  const data = payload as Record<string, unknown>;
  const localId = ((entry as Record<string, unknown>)._localId as number) ?? 0;

  switch (entity_type) {
    case "patient":
      return applyPatient(operation, data, localId);
    case "appointment":
      return applyAppointment(operation, data, localId);
    case "bill":
      return applyBill(operation, data, localId);
    default:
      throw new Error(`Unknown entity type: ${entity_type}`);
  }
}

/**
 * LWW conflict check: if the client sends an updated_at timestamp and the server
 * record has been modified more recently, throw a conflict error.
 * The client will then pull the newer version on the next sync cycle.
 */
function checkConflict(serverUpdatedAt: Date, clientUpdatedAt: string | undefined): void {
  if (!clientUpdatedAt) return; // No timestamp from client — no conflict check possible
  const clientTime = new Date(clientUpdatedAt);
  if (serverUpdatedAt > clientTime) {
    throw new Error("conflict: server record is newer");
  }
}

async function applyPatient(
  operation: string,
  data: Record<string, unknown>,
  localId: number,
): Promise<SyncPushResultItem> {
  if (operation === "create") {
    const patient = await prisma.patient.create({
      data: {
        name: data.name as string,
        age: data.age as number,
        gender: data.gender as string,
        phone: (data.phone as string) ?? "",
        address: (data.address as string) ?? "",
      },
    });
    return { entity_type: "patient", local_id: localId, server_id: patient.id };
  }

  if (operation === "update") {
    const serverId = data.server_id as string;
    const existing = await prisma.patient.findUnique({ where: { id: serverId } });
    if (!existing) throw new Error(`Patient ${serverId} not found`);
    checkConflict(existing.updatedAt, data.updated_at as string | undefined);

    const patient = await prisma.patient.update({
      where: { id: serverId },
      data: {
        ...(data.name !== undefined && { name: data.name as string }),
        ...(data.age !== undefined && { age: data.age as number }),
        ...(data.gender !== undefined && { gender: data.gender as string }),
        ...(data.phone !== undefined && { phone: data.phone as string }),
        ...(data.address !== undefined && { address: data.address as string }),
      },
    });
    return { entity_type: "patient", local_id: localId, server_id: patient.id };
  }

  if (operation === "delete") {
    const serverId = data.server_id as string;
    await prisma.patient.delete({ where: { id: serverId } });
    return { entity_type: "patient", local_id: localId, server_id: serverId };
  }

  throw new Error(`Unknown operation: ${operation}`);
}

async function applyAppointment(
  operation: string,
  data: Record<string, unknown>,
  localId: number,
): Promise<SyncPushResultItem> {
  if (operation === "create") {
    const patientId = data.patient_server_id as string;
    if (!patientId) {
      throw new Error("patient_server_id is required to create an appointment");
    }
    const appt = await prisma.appointment.create({
      data: {
        patientId,
        doctor: data.doctor as string,
        datetime: data.datetime as string,
        notes: (data.notes as string) ?? "",
        status: (data.status as string) ?? "Scheduled",
      },
    });
    return { entity_type: "appointment", local_id: localId, server_id: appt.id };
  }

  if (operation === "update") {
    const serverId = data.server_id as string;
    const existing = await prisma.appointment.findUnique({ where: { id: serverId } });
    if (!existing) throw new Error(`Appointment ${serverId} not found`);
    checkConflict(existing.updatedAt, data.updated_at as string | undefined);

    const appt = await prisma.appointment.update({
      where: { id: serverId },
      data: {
        ...(data.doctor !== undefined && { doctor: data.doctor as string }),
        ...(data.datetime !== undefined && { datetime: data.datetime as string }),
        ...(data.status !== undefined && { status: data.status as string }),
        ...(data.notes !== undefined && { notes: data.notes as string }),
      },
    });
    return { entity_type: "appointment", local_id: localId, server_id: appt.id };
  }

  if (operation === "delete") {
    const serverId = data.server_id as string;
    await prisma.appointment.delete({ where: { id: serverId } });
    return { entity_type: "appointment", local_id: localId, server_id: serverId };
  }

  throw new Error(`Unknown operation: ${operation}`);
}

async function applyBill(
  operation: string,
  data: Record<string, unknown>,
  localId: number,
): Promise<SyncPushResultItem> {
  if (operation === "create") {
    const patientId = data.patient_server_id as string;
    if (!patientId) {
      throw new Error("patient_server_id is required to create a bill");
    }
    const bill = await prisma.bill.create({
      data: {
        patientId,
        description: data.description as string,
        amount: data.amount as number,
        status: (data.status as string) ?? "Pending",
      },
    });
    return { entity_type: "bill", local_id: localId, server_id: bill.id };
  }

  if (operation === "update") {
    const serverId = data.server_id as string;
    const existing = await prisma.bill.findUnique({ where: { id: serverId } });
    if (!existing) throw new Error(`Bill ${serverId} not found`);
    checkConflict(existing.updatedAt, data.updated_at as string | undefined);

    const bill = await prisma.bill.update({
      where: { id: serverId },
      data: {
        ...(data.description !== undefined && { description: data.description as string }),
        ...(data.amount !== undefined && { amount: data.amount as number }),
        ...(data.status !== undefined && { status: data.status as string }),
      },
    });
    return { entity_type: "bill", local_id: localId, server_id: bill.id };
  }

  if (operation === "delete") {
    const serverId = data.server_id as string;
    await prisma.bill.delete({ where: { id: serverId } });
    return { entity_type: "bill", local_id: localId, server_id: serverId };
  }

  throw new Error(`Unknown operation: ${operation}`);
}

export default router;
