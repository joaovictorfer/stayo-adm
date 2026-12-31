import { z } from "zod";
import { pageSchema, referenceSchema } from "./contracts";
import { adminReservationSchema } from "./provider-contracts";

export interface SyncIssue {
  code: string;
  kind: "statement" | "finance" | "write" | "remove" | "flow" | "identity";
  reason: string;
}
export const emptySyncTotals = () => ({
  imported: 0,
  updated: 0,
  found: 0,
  removed: 0,
  kept: 0,
  legacy: 0,
  failed: 0,
  preserved: 0,
  protected: 0,
  issues: [] as SyncIssue[],
});
export type SyncTotals = ReturnType<typeof emptySyncTotals>;

/** Three reservations × two provider reads = at most six outbound requests. */
export async function mapSyncPool<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  let stopped = false;
  async function read() {
    while (!stopped && next < items.length) {
      const index = next++;
      try {
        output[index] = await work(items[index]!);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 3) }, read));
  return output;
}

const syncPageSchema = z.object({
  items: z.array(referenceSchema.passthrough()).max(100),
  page: pageSchema,
});

export function validateSyncPage(data: unknown, seenIds: Set<string>, seenCursors: Set<string>) {
  const parsed = syncPageSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error("Paginação incompleta ou inválida. Os registros anteriores foram preservados.");
  }
  const { items, page } = parsed.data;
  const cursor = page.next_cursor;
  if (
    page.count !== items.length ||
    page.count > page.limit ||
    (!items.length && (page.has_more || seenCursors.size > 0)) ||
    (cursor !== null && (!cursor.trim() || seenCursors.has(cursor)))
  ) {
    throw new Error("Paginação incompleta ou repetida. Os registros anteriores foram preservados.");
  }
  for (const item of items) {
    if (seenIds.has(item.id)) {
      throw new Error("Lista repetida. Os registros anteriores foram preservados.");
    }
    seenIds.add(item.id);
  }
  if (cursor !== null) seenCursors.add(cursor);
  return { items, cursor };
}

// A projeção da Central admite campos nulos. Antes de reconciliar o mês, inclusive
// no cache anual, precisamos conseguir classificar cada linha sem inferir ausências.
const syncReservationSchema = adminReservationSchema
  .pick({
    channel: true,
    reservation_code: true,
    external_reservation_id: true,
    guest_name: true,
    web_checkin_status: true,
  })
  .partial()
  .extend({
    id: referenceSchema.shape.id,
    property_id: referenceSchema.shape.id,
    checkin_date: z.string().date(),
    checkout_date: z.string().date(),
    is_block: adminReservationSchema.shape.is_block,
    cancelled_at: adminReservationSchema.shape.cancelled_at.optional(),
    // STAYO.APP • public.reservation_status
    status: z.enum(["confirmed", "pending", "cancelled", "in_progress", "finished"]),
  });

export function validateReservationList(
  items: unknown,
  propertyId: string | null,
): asserts items is z.infer<typeof syncReservationSchema>[] {
  const invalid =
    "Lista de reservas incompleta ou divergente. Os registros anteriores foram preservados.";
  if (!Array.isArray(items) || !referenceSchema.shape.id.safeParse(propertyId).success) {
    throw new Error(invalid);
  }
  const ids = new Set<string>();
  for (const item of items) {
    const parsed = syncReservationSchema.safeParse(item);
    if (!parsed.success) throw new Error(invalid);
    const row = parsed.data;
    if (
      row.property_id !== propertyId ||
      row.checkout_date < row.checkin_date ||
      (row.cancelled_at != null && row.status !== "cancelled") ||
      row.id !== row.id.toLowerCase() ||
      ids.has(row.id)
    ) {
      throw new Error(invalid);
    }
    ids.add(row.id);
  }
}

export const monthsFrom = (today: string, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const [y = 0, m = 1] = today.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7);
  });

export function addSyncTotals(target: SyncTotals, result: SyncTotals) {
  for (const key of [
    "imported",
    "updated",
    "found",
    "removed",
    "kept",
    "legacy",
    "failed",
    "preserved",
    "protected",
  ] as const)
    target[key] += result[key];
  target.issues.push(...result.issues);
}
