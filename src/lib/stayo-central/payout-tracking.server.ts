import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { gate, checkPayoutLink, missingPayoutTable } from "./sync.server";
import { readPortfolioPages } from "../api/portfolio-pages";
type Connection = SupabaseClient<Database>;
type Run = {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "success" | "partial" | "failed";
  properties: number;
  failed_properties: number;
  imported: number;
  updated: number;
  failed: number;
};
type Enrollment = { implementation_id: string; core_property_id: string; enabled: boolean };
type Tracking = {
  public: {
    Tables: {
      payout_sync_enrollments: { Row: Enrollment; Insert: never; Update: never; Relationships: [] };
      payout_sync_runs: { Row: Run; Insert: Partial<Run>; Update: Partial<Run>; Relationships: [] };
    };
    Views: Record<never, never>;
    Functions: {
      admin_set_payout_sync: {
        Args: { _implementation_id: string; _core_property_id: string; _enabled: boolean };
        Returns: boolean;
      };
    };
  };
};
const client = (db: Connection) => db as unknown as SupabaseClient<Tracking>;

export async function readTracking(db: Connection) {
  await gate({ supabase: db });
  const c = client(db);
  const [enrolled, last] = await Promise.all([
    readPortfolioPages((start, end) =>
      c
        .from("payout_sync_enrollments")
        .select("id:implementation_id,core_property_id", { count: "exact" })
        .eq("enabled", true)
        .order("implementation_id")
        .range(start, end),
    ).catch((error: unknown) => {
      if (missingPayoutTable(error, "payout_sync_enrollments")) return null;
      throw error;
    }),
    c
      .from("payout_sync_runs")
      .select("started_at,finished_at,status,failed,properties,failed_properties")
      .order("started_at", { ascending: false })
      .limit(2),
  ]);
  if (enrolled === null && missingPayoutTable(last.error, "payout_sync_runs"))
    return { legacyTracking: true, enrolled: [], latest: null, previous: null };
  if (enrolled === null || last.error || !last.data)
    throw new Error("Atualização automática indisponível.");
  return {
    legacyTracking: false,
    enrolled,
    latest: last.data[0] ?? null,
    previous: last.data[1] ?? null,
  };
}
export async function changeTracking(
  db: Connection,
  request: { implementationId: string; propertyId: string; enabled: boolean },
) {
  const http = await gate({ supabase: db });
  if (request.enabled) {
    const p = await db
      .from("implementation_projects")
      .select("id,nickname,unit,tower,condominium_name,core_property_id")
      .eq("id", request.implementationId)
      .single();
    if (p.error || !p.data || p.data.core_property_id !== request.propertyId)
      throw new Error("Confira o vínculo.");
    await checkPayoutLink(http, p.data);
  }
  const { error, data } = await client(db).rpc("admin_set_payout_sync", {
    _implementation_id: request.implementationId,
    _core_property_id: request.propertyId,
    _enabled: request.enabled,
  });
  if (error || data !== request.enabled) throw new Error("Atualização não confirmada.");
  return data;
}

type Summary = {
  properties: number;
  failedProperties: number;
  imported: number;
  updated: number;
  failed: number;
};
export async function trackJob(db: Connection, execute: () => Promise<Summary>) {
  const c = client(db);
  const { data, error } = await c
    .from("payout_sync_runs")
    .insert({ status: "running" })
    .select("id")
    .single();
  // A instalação anterior à 0118 já executava a rotina sem registrar os horários.
  const legacy = missingPayoutTable(error, "payout_sync_runs");
  if (!legacy && (error || !data)) throw new Error("Falha ao iniciar acompanhamento.");
  const finish = async (status: Run["status"], result?: Summary) => {
    if (legacy || !data) return;
    const saved = await c
      .from("payout_sync_runs")
      .update({
        status,
        finished_at: new Date().toISOString(),
        properties: result?.properties ?? 0,
        failed_properties: result?.failedProperties ?? 0,
        imported: result?.imported ?? 0,
        updated: result?.updated ?? 0,
        failed: result?.failed ?? 1,
      })
      .eq("id", data.id);
    if (saved.error) throw new Error("Falha ao registrar resultado.");
  };
  let result;
  try {
    result = await execute();
  } catch {
    await finish("failed");
    throw new Error("Falha na sincronização.");
  }
  const partial = result.failed > 0 || result.failedProperties > 0;
  await finish(partial ? "partial" : "success", result);
  return {
    tracked: !legacy,
    ok: !partial,
    partial,
    properties: result.properties,
    failedProperties: result.failedProperties,
    imported: result.imported,
    updated: result.updated,
    failed: result.failed,
  };
}
