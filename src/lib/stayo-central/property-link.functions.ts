import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import type { CentralErrorKind } from "./contracts";
import type { AppPropertyCandidate } from "./property-link";
import type { adminPropertySchema } from "./provider-contracts";
import { commercialCodes, hasPropertyConflict } from "../property-conflict";

type AdminClient = SupabaseClient<Database>;
type Property = z.infer<typeof adminPropertySchema>;

type Failure = {
  ok: false;
  kind:
    | CentralErrorKind
    | "linked_elsewhere"
    | "needs_ack"
    | "same_already"
    | "not_ready"
    | "changed"
    | "identity_conflict";
};
const fail = (kind: Failure["kind"]): Failure => ({ ok: false, kind });

/** Mesmo gate dos demais leitores: só administradores; consumidor fica desligado até a homologação. */
async function consumerFor(ctx: { supabase: Pick<AdminClient, "rpc">; userId: string }) {
  const { data: allowed, error } = await ctx.supabase.rpc("has_admin_role", {
    roles: ["super_admin", "admin"],
  });
  if (error || allowed !== true) return { error: fail("forbidden") };
  const token = process.env["STAYO_API_TOKEN"];
  if (!token) return { error: fail("not_configured") };
  const { createCentralConsumer, CENTRAL_PRODUCTION_ENABLED } = await import("./consumer.server");
  if (!CENTRAL_PRODUCTION_ENABLED) return { error: fail("connection_disabled") };
  const { createCentralHttp } = await import("./http.server");
  const consumer = createCentralConsumer({
    token,
    loadAccess: async () => ({
      userId: ctx.userId,
      adminAllowed: true,
      sensitiveAllowed: false,
      projects: [],
      owners: [],
    }),
  });
  return { consumer, http: createCentralHttp({ token }) };
}

function toCandidate(p: Property, linked: Map<string, string>): AppPropertyCandidate | null {
  if (!p.id || !["active", "ativo"].includes(p.status?.trim().toLowerCase() ?? "")) return null;
  const a = p.address;
  const address = [a.street, a.number, a.complement].filter(Boolean).join(", ") || null;
  return {
    id: p.id,
    name: p.name ?? null,
    code: commercialCodes(p)[0] ?? p.property_code ?? p.code ?? null,
    address,
    city: [p.city, p.state].filter(Boolean).join("/") || null,
    linkedToCode: linked.get(p.id) ?? null,
  };
}

async function linkedMap(supabase: Pick<AdminClient, "from">, exceptId: string) {
  const { data, error, count } = await supabase
    .from("implementation_projects")
    .select("id,code,core_property_id", { count: "exact" })
    .not("core_property_id", "is", null);
  if (error || !data || data.length !== count) return null;
  const linked = new Map<string, string>();
  for (const project of data ?? []) {
    if (project.id !== exceptId && project.core_property_id !== null)
      linked.set(project.core_property_id, project.code ?? "outra ficha");
  }
  return linked;
}

export const appLinkAvailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "no-store");
    const r = await consumerFor(context);
    return r.error ? { enabled: false, kind: r.error.kind } : { enabled: true, kind: null };
  });

export const searchAppProperties = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({ implementationId: z.string().uuid(), query: z.string().trim().min(2).max(80) })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const r = await consumerFor(context);
    if (r.error) return r.error;
    const { matchesQuery } = await import("./property-link");
    const linked = await linkedMap(context.supabase, data.implementationId);
    if (!linked) return fail("unavailable");
    const found: AppPropertyCandidate[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = await r.consumer.list("properties", {
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      if (!res.ok) return fail(res.kind);
      for (const p of res.data.data.items) {
        const c = toCandidate(p, linked);
        if (c && matchesQuery(c, data.query)) found.push(c);
      }
      if (!res.data.data.page.has_more || found.length >= 20) break;
      cursor = res.data.data.page.next_cursor ?? undefined;
    }
    return { ok: true as const, items: found.slice(0, 20) };
  });

export const linkAppProperty = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        implementationId: z.string().uuid(),
        corePropertyId: z.string().uuid(),
        expectedUpdatedAt: z.string().datetime({ offset: true }),
        acknowledged: z.boolean(),
      })
      .parse(i),
  )
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const r = await consumerFor(context);
    if (r.error) return r.error;
    const { adminPropertySchema, providerEnvelope } = await import("./provider-contracts");
    // Relê o imóvel na origem: nunca grava um id que o APP não confirmou agora.
    const res = await r.http.get(
      `/admin/properties/${data.corePropertyId}`,
      providerEnvelope(adminPropertySchema),
    );
    if (!res.ok) return fail(res.kind);
    if (res.data.data.id !== data.corePropertyId) return fail("invalid_response");
    const { data: project, error } = await context.supabase
      .from("implementation_projects")
      .select(
        "id,core_property_id,core_owner_id,condominium_name,unit,address,tower,nickname,updated_at",
      )
      .eq("id", data.implementationId)
      .maybeSingle();
    if (error || !project) return fail("forbidden");
    if (project.updated_at !== data.expectedUpdatedAt) return fail("changed");
    const linked = await linkedMap(context.supabase, data.implementationId);
    if (!linked) return fail("unavailable");
    const cand = toCandidate(res.data.data, linked);
    if (!cand) return fail("not_ready");
    const owners = res.data.data.owners.filter(
      (o) =>
        o.owner_id &&
        ["ativo", "active"].includes(o.status?.toLowerCase() ?? "") &&
        ["titular", "owner", "proprietario", "proprietário"].includes(o.role?.toLowerCase() ?? ""),
    );
    const differentOwner =
      !!project.core_owner_id &&
      owners.length > 0 &&
      !owners.some((o) => o.owner_id === project.core_owner_id);
    const { compareProperty, decideLink } = await import("./property-link");
    const differences = compareProperty(
      { condominium: project.condominium_name, unit: project.unit, address: project.address },
      cand,
    ).filter((x) => x.differs).length;
    const decision = decideLink({
      currentCoreId: project.core_property_id,
      candidateId: cand.id,
      linkedToOtherCode: cand.linkedToCode,
      differences,
      acknowledged: data.acknowledged,
      identityConflict: differentOwner || hasPropertyConflict(project, res.data.data),
    });
    if (!decision.ok) return fail(decision.reason);
    // O fluxo normal só cria um vínculo. Mudanças posteriores exigem reconciliação.
    const { data: saved, error: upErr } = await context.supabase
      .from("implementation_projects")
      .update({ core_property_id: cand.id })
      .eq("id", data.implementationId)
      .is("core_property_id", null)
      .eq("updated_at", project.updated_at)
      .select("id,core_property_id")
      .maybeSingle();
    if (upErr) return fail(upErr.code === "23505" ? "linked_elsewhere" : "forbidden");
    if (saved?.id !== data.implementationId || saved.core_property_id !== cand.id)
      return fail("changed");
    await context.supabase.from("audit_logs").insert({
      actor_id: context.userId,
      event: "core.property_linked",
      entity_type: "implementation",
      entity_id: data.implementationId,
      metadata: {
        differences,
        previous_property_id: null,
        core_property_id: cand.id,
        previous_updated_at: project.updated_at,
      },
    });
    return { ok: true as const };
  });
