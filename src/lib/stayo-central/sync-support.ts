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
  protected: 0,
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
