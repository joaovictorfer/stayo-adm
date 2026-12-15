import { z } from "zod";

// C1 is installed separately. Keep its proposed RPC type local until the
// authoritative Supabase types can be regenerated from an approved schema.
const ids = z.array(
  z
    .string()
    .uuid()
    .transform((id) => id.toLowerCase()),
);
const scopeSchema = z
  .object({
    active: z.boolean(),
    implementation_ids: ids,
    core_property_ids: ids,
    reservation_ids: ids,
    central_reservation_ids: ids,
    task_ids: ids,
  })
  .strict();

export type ReviewScope = z.infer<typeof scopeSchema>;
export interface ReviewTarget {
  implementationId?: string | null | undefined;
  corePropertyId?: string | null | undefined;
  reservationId?: string | null | undefined;
  centralReservationId?: string | null | undefined;
  taskId?: string | null | undefined;
}

export const REVIEW_MESSAGE = "Vínculo em revisão";
export const REVIEW_UNAVAILABLE =
  "Não foi possível verificar os vínculos. Tente novamente antes de continuar.";

export function isReviewError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.includes(REVIEW_MESSAGE)
  );
}

// The query result helps present the scope and skip items in a batch.
// Only Postgres can serialize the final decision with the actual mutation.
export function readReviewScope(db: { rpc: unknown }): Promise<ReviewScope> {
  return readScope(db, "c1_review_scope");
}

// The operational release does not release legacy links, accounts or provider screens.
export function readExternalScope(db: { rpc: unknown }): Promise<ReviewScope> {
  return readScope(db, "c1_external_scope");
}

// Operational resumption never authorizes an export. Missing RPCs are not a release.
export function readFinancialScope(db: { rpc: unknown }): Promise<ReviewScope> {
  return readScope(db, "c1_financial_scope");
}

type ScopeRpc = "c1_review_scope" | "c1_external_scope" | "c1_financial_scope";

function hasExactPair(ids: string[]) {
  return ids.length === 2 && ids[0] !== ids[1];
}

async function readScope(db: { rpc: unknown }, name: ScopeRpc): Promise<ReviewScope> {
  const client = db as {
    rpc(name: ScopeRpc): PromiseLike<{ data: unknown; error: unknown }>;
  };
  let denied = false;
  try {
    const { data, error } = await client.rpc(name);
    denied =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      ["42501", "PGRST301", "PGRST302", "PGRST303"].includes(String(error.code));
    const result = scopeSchema.safeParse(data);
    if (!error && result.success) {
      const s = result.data;
      if (
        s.active
          ? hasExactPair(s.implementation_ids) && hasExactPair(s.core_property_ids)
          : !s.implementation_ids.length &&
            !s.core_property_ids.length &&
            !s.reservation_ids.length &&
            !s.central_reservation_ids.length &&
            !s.task_ids.length
      )
        return s;
    }
  } catch {
    // Never log upstream response bodies or infer "inactive" from an error.
  }
  // Preserve only the authorization category, never a provider payload.
  if (denied) throw Object.assign(new Error(REVIEW_UNAVAILABLE), { code: "42501" });
  throw new Error(REVIEW_UNAVAILABLE);
}

function matches(list: string[], value: string | null | undefined) {
  return !!value && list.includes(value.trim().toLowerCase());
}

/** Nullable scope is for rendering while loading. Writes must read a fresh scope. */
export function isUnderReview(s: ReviewScope | null | undefined, t: ReviewTarget): boolean {
  return (
    !!s?.active &&
    (matches(s.implementation_ids, t.implementationId) ||
      matches(s.core_property_ids, t.corePropertyId) ||
      matches(s.reservation_ids, t.reservationId) ||
      matches(s.central_reservation_ids, t.centralReservationId) ||
      matches(s.task_ids, t.taskId))
  );
}

export function assertNotUnderReview(scope: ReviewScope, target: ReviewTarget): void {
  if (isUnderReview(scope, target)) throw new Error(REVIEW_MESSAGE);
}
