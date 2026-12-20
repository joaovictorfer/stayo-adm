import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../../integrations/supabase/types";
import { hashToken } from "../api/token-hash";
import { ownerSessionId } from "../owner-portal-eligibility";
import { inspect, issueEntry, linkFields } from "./link.server";

export type Db = SupabaseClient<Database>;
type Insert = Database["public"]["Tables"]["audit_logs"]["Insert"];
const entity = "owner_calendar_v1";
const metadata = z
  .object({
    previous: z.string().uuid().nullable(),
    owner: ownerSessionId,
    generation: z.string().uuid(),
    identity: z.string().regex(/^[a-f0-9]{64}$/),
    start: z.string().date(),
    end: z.string().date().nullable(),
    by: ownerSessionId,
  })
  .strict();
type Metadata = z.infer<typeof metadata>;
type Change = { id: string; granted: boolean; data: Metadata };
export const revision = (...values: unknown[]) => hashToken(JSON.stringify([entity, ...values]));

export function complete<T>(r: { error: unknown; data: T[] | null; count: number | null }) {
  if (r.error || !r.data || r.count !== r.data.length) throw Error("Leitura incompleta");
  return r.data;
}

// Mesma PK para as duas decisões concorrentes sobre a mesma versão.
// Um INSERT único do PostgREST inclui a reserva da geração e a própria emissão.
// A ordem é dada pela cadeia e independe da precisão do relógio.
async function nextId(scope: string, id: string, previous: string | null) {
  const h = await revision(scope, id, previous);
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join(
    "-",
  );
}

export async function changes(db: Db, propertyId?: string) {
  const query = db
    .from("audit_logs")
    .select(linkFields, { count: "exact" })
    .eq("entity_type", entity)
    .is("actor_id", null);
  const result = await (propertyId ? query.eq("entity_id", propertyId) : query);
  const groups = new Map<string, Map<string | null, Change>>();
  for (const row of complete(result)) {
    const id = ownerSessionId.parse(row.entity_id);
    const data = metadata.parse(row.metadata);
    if (
      !["assigned", "removed"].includes(row.event) ||
      row.id !== (await nextId("unit", id, data.previous))
    )
      throw Error("Vínculo inválido");
    const chain = groups.get(id) ?? new Map<string | null, Change>();
    if (chain.has(data.previous)) throw Error("Versão ambígua");
    chain.set(data.previous, { id: row.id, granted: row.event === "assigned", data });
    groups.set(id, chain);
  }
  const heads = new Map<string, Change>();
  for (const [id, chain] of groups) {
    let prev: string | null = null;
    for (let i = 0; i < chain.size; i++) {
      const change = chain.get(prev);
      if (!change) throw Error("Versão incompleta");
      prev = change.id;
      heads.set(id, change);
    }
    if (chain.has(prev)) throw Error("Versão circular");
  }
  return heads;
}

type Generation = { id: string; current: Awaited<ReturnType<typeof inspect>> };
export async function generations(db: Db) {
  const entries = complete(
    await db
      .from("audit_logs")
      .select(linkFields, { count: "exact" })
      .eq("entity_type", "owner_direct_v1")
      .is("actor_id", null)
      .in("event", ["issued", "revoked"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
  );
  const result = new Map<string, Generation>();
  for (const row of entries) {
    if (!row.entity_id || result.has(row.entity_id)) continue;
    result.set(row.entity_id, { id: row.id, current: await inspect(row, row.entity_id) });
  }
  return result;
}

export async function recordChange(
  db: Db,
  propertyId: string,
  actor: string,
  prior: Change | undefined,
  decision: {
    owner: string;
    identity: string;
    start: string;
    end: string | null;
    link: Generation | undefined;
  } | null,
) {
  const previous = prior?.id ?? null;
  const id = await nextId("unit", propertyId, previous);
  const rows: Insert[] = [];
  let data: Metadata;
  if (decision) {
    const { owner, identity, start, end, link } = decision;
    if (prior?.granted || (link?.current && !link.current.calendarOnly))
      throw Error("Conflito de acesso");
    let generation = link?.current?.generation;
    if (!generation) {
      const issued = await issueEntry(owner, actor, true);
      generation = issued.id;
      rows.push(issued, {
        id: await nextId("issue", owner, link?.id ?? null),
        entity_type: "owner_calendar_issue_v1",
        entity_id: owner,
        actor_id: null,
        event: "reserved",
        metadata: { by: actor, generation },
        request_id: null,
      });
    }
    data = { by: actor, owner, generation, start, end, identity, previous };
  } else {
    if (!prior?.granted) throw Error("Vínculo ausente");
    data = { ...prior.data, by: actor, previous };
  }
  rows.push({
    id,
    entity_type: entity,
    entity_id: propertyId,
    event: decision ? "assigned" : "removed",
    metadata: metadata.parse(data),
    actor_id: null,
    request_id: null,
  });
  const { error } = await db.from("audit_logs").insert(rows);
  if (error?.code === "23505") return null;
  if (error) throw Error("Falha no registro");
  return { id, generation: data.generation };
}
