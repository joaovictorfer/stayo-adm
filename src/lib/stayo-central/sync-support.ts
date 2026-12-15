import { syncReservationList, type SyncReservation } from "./contracts";

export interface SyncIssue {
  code: string;
  kind: "statement" | "finance" | "write" | "remove" | "flow" | "identity" | "review";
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
  pendingReview: 0,
  reviewUpdates: 0,
  identityUpdates: 0,
  protected: 0,
  scopeFailures: 0,
  readFailures: 0,
  writeFailures: 0,
  authorizationFailures: 0,
  skippedProjects: [] as string[],
  skippedReservations: 0,
  issues: [] as SyncIssue[],
});
export type SyncTotals = ReturnType<typeof emptySyncTotals>;

/** Three reservations × two provider reads = at most six outbound requests. */
export async function mapSyncPool<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const output: R[] = [];
  for (let i = 0; i < items.length; i += 3) output.push(...await Promise.all(items.slice(i, i + 3).map(work)));
  return output;
}

export function validateSyncPage(data: unknown, seenIds: Set<string>, seenCursors: Set<string>) {
  if (!data || typeof data !== "object" || !("items" in data) || !("page" in data)) throw new Error("Lista de reservas inválida; os registros anteriores foram preservados.");
  const { items, page } = data as { items: unknown; page: unknown };
  if (!Array.isArray(items) || !page || typeof page !== "object" || !("has_more" in page) || typeof page.has_more !== "boolean") throw new Error("Paginação inválida; os registros anteriores foram preservados.");
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.id !== "string" || seenIds.has(item.id)) throw new Error("Lista repetida ou inválida; os registros anteriores foram preservados.");
    seenIds.add(item.id);
  }
  if (!page.has_more) return { items, cursor: null };
  const cursor = "next_cursor" in page ? page.next_cursor : null;
  if (typeof cursor !== "string" || !cursor || seenCursors.has(cursor)) throw new Error("Paginação incompleta ou repetida; os registros anteriores foram preservados.");
  seenCursors.add(cursor);
  return { items, cursor };
}

export const monthsFrom = (today: string, n: number) => Array.from({ length: n }, (_, i) => {
  const [y = 0, m = 1] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7);
});

export function addSyncTotals(target: SyncTotals, result: SyncTotals) {
  for (const key of ["imported", "updated", "found", "removed", "kept", "legacy", "failed", "preserved", "protected"] as const) target[key] += result[key];
  target.pendingReview += result.pendingReview;
  target.reviewUpdates += result.reviewUpdates;
  target.identityUpdates += result.identityUpdates;
  target.scopeFailures += result.scopeFailures;
  target.readFailures += result.readFailures;
  target.writeFailures += result.writeFailures;
  target.authorizationFailures += result.authorizationFailures;
  target.skippedProjects.push(...result.skippedProjects);
  target.skippedReservations += result.skippedReservations;
  target.issues.push(...result.issues);
}

export function syncAccessDenied(error: unknown) {
  if (!error || typeof error !== "object") return false;
  return (
    ("code" in error &&
      ["42501", "PGRST301", "PGRST302", "PGRST303"].includes(String(error.code))) ||
    ("kind" in error && (error.kind === "unauthorized" || error.kind === "forbidden")) ||
    ("status" in error && (error.status === 401 || error.status === 403))
  );
}

/** Ordem PostgreSQL DESC. O Date do JS sozinho descartaria os três últimos dígitos. */
function micros(value: string) {
  const tail = (value.split(".")[1]?.match(/^\d+/)?.[0] ?? "").padEnd(6, "0").slice(3);
  return BigInt(Date.parse(value)) * 1000n + BigInt(tail);
}

export function validateReservationPage(
  envelope: unknown,
  propertyId: string | undefined,
  limit: number,
  previous: SyncReservation | undefined,
) {
  const result = syncReservationList.safeParse(envelope);
  if (!result.success) throw new Error("Paginação ou conteúdo de reservas inválido.");
  const { items, page } = result.data.data;
  if (
    page.limit !== limit ||
    page.count > limit ||
    (page.has_more && page.count !== limit) ||
    (!page.count && previous)
  )
    throw new Error("Paginação de reservas incompleta.");

  let last = previous;
  for (const row of items) {
    if (row.property_id !== propertyId)
      throw new Error("A lista de reservas não corresponde ao imóvel solicitado.");
    if (last) {
      const delta = micros(row.updated_at) - micros(last.updated_at);
      if (delta > 0n || (delta === 0n && row.id >= last.id))
        throw new Error("Paginação de reservas repetida ou fora de ordem.");
    }
    last = row;
  }
  // Constrói o cursor canônico do último item sem aceitar padding ou filtros arbitrários.
  if (
    page.has_more &&
    (!last ||
      page.next_cursor !== Buffer.from(last.updated_at + "|" + last.id).toString("base64url"))
  )
    throw new Error("Paginação de reservas com cursor inválido.");
  return result.data.data;
}
