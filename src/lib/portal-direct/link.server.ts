import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../integrations/supabase/types";
import { ownerPortalCode } from "../owner-portal-code";

type Db = SupabaseClient<Database>;
const scope = "owner_direct_v1";
const ttl = 90 * 24 * 60 * 60 * 1000;
const hex64 = /^[0-9a-f]{64}$/;
const text = new TextEncoder();
const hex = (v: ArrayBuffer) =>
  Array.from(new Uint8Array(v), (b) => b.toString(16).padStart(2, "0")).join("");
const digest = async (v: string) => hex(await crypto.subtle.digest("SHA-256", text.encode(v)));
const equal = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
};

// Separação criptográfica de chaves. O material de origem nunca sai do servidor.
// Uma chave exclusiva pode ser provisionada no cofre. A troca invalida os links.
async function derive(context: "link" | "session", payload: string) {
  const root = process.env["STAYO_OWNER_PORTAL_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!root || root.length < 32 || root.startsWith("sb_publishable_"))
    throw Error("Proteção indisponível");
  const source = await crypto.subtle.importKey("raw", text.encode(root), "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: text.encode("stayo/adm/owner-direct/v1"),
      info: text.encode(context),
    },
    source,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, text.encode(payload)));
}

// O PK de 128 bits é apenas um índice. A verificação exige os 256 bits e
// confirmação da última geração emitida por serviço, inclusive após revogação.
function index(hash: string) {
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join("-");
}
export const linkFields = "id,entity_id,event,metadata,request_id,created_at" as const;
type Entry = Pick<
  Database["public"]["Tables"]["audit_logs"]["Row"],
  "id" | "entity_id" | "event" | "metadata" | "request_id" | "created_at"
>;
export type Link = {
  ownerId: string;
  code: string;
  generation: string;
  session: string;
  until: number;
  calendarOnly?: true;
};
export type ManagementResult =
  | { status: "ready"; secret: string; expiresAt: string }
  | { status: "empty" | "unavailable" | "denied" };
export async function latest(db: Db, ownerId: string) {
  const r = await db
    .from("audit_logs")
    .select(linkFields)
    .eq("entity_type", scope)
    .eq("entity_id", ownerId)
    .is("actor_id", null)
    .in("event", ["issued", "revoked"])
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (r.error) throw Error("Auditoria indisponível");
  return r.data;
}
async function active(db: Db, ownerId: string) {
  const r = await db
    .from("owner_records")
    .select("id,lifecycle_status")
    .eq("id", ownerId)
    .maybeSingle();
  if (r.error) throw Error("Cadastro indisponível");
  return r.data?.id === ownerId && ["ativo", "prospect"].includes(r.data.lifecycle_status);
}
export async function inspect(row: Entry | null, ownerId: string) {
  if (!row || row.event !== "issued" || row.entity_id !== ownerId || !row.request_id) return null;
  const until = Date.parse(row.created_at) + ttl;
  if (!Number.isFinite(until) || until <= Date.now() || until > Date.now() + ttl + 60000)
    return null;
  const md = row.metadata;
  if (
    !md ||
    typeof md !== "object" ||
    Array.isArray(md) ||
    typeof md["salt"] !== "string" ||
    !hex64.test(md["salt"])
  )
    return null;
  const secret = await derive(
    "link",
    (md["access"] === "calendar" ? "calendar/" : "") + ownerId + "/" + md["salt"],
  );
  const hash = await digest(secret);
  if (!equal(hash, row.request_id) || index(hash) !== row.id) return null;
  return { secret, until, generation: row.id, calendarOnly: md["access"] === "calendar" };
}

// O primeiro vínculo e a geração do link podem ser inseridos juntos, numa única
// chamada transacional. Somente o servidor cria o segredo. Ele nunca é gravado.
export async function issueEntry(ownerId: string, actorId: string, calendarOnly = false) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const hash = await digest(
    await derive("link", (calendarOnly ? "calendar/" : "") + ownerId + "/" + salt),
  );
  return {
    id: index(hash),
    actor_id: null,
    event: "issued",
    entity_type: scope,
    entity_id: ownerId,
    request_id: hash,
    metadata: { by: actorId, salt, ...(calendarOnly ? { access: "calendar" } : {}) },
  };
}

export async function manage(
  db: Db,
  ownerId: string,
  actorId: string,
  action: "status" | "issue" | "revoke",
  commercial = false,
): Promise<ManagementResult> {
  if (commercial && (await inspect(await latest(db, ownerId), ownerId))?.calendarOnly)
    return { status: "denied" };
  if (action === "revoke") {
    const r = await db.from("audit_logs").insert({
      actor_id: null,
      event: "revoked",
      entity_type: scope,
      entity_id: ownerId,
      metadata: { by: actorId },
    });
    if (r.error || (await latest(db, ownerId))?.event !== "revoked")
      throw Error("Não foi possível revogar.");
    return { status: "empty" };
  }
  if (!(await active(db, ownerId))) return { status: "denied" };
  let verified = await inspect(await latest(db, ownerId), ownerId);
  if (!verified && action === "issue") {
    const r = await db.from("audit_logs").insert(await issueEntry(ownerId, actorId));
    if (r.error) throw Error("Não foi possível registrar o acesso.");
    verified = await inspect(await latest(db, ownerId), ownerId);
    if (!verified || !(await active(db, ownerId))) return { status: "unavailable" };
  }
  if (commercial && verified?.calendarOnly) return { status: "denied" };
  return verified
    ? {
        status: "ready",
        secret: verified.secret,
        expiresAt: new Date(verified.until).toISOString(),
      }
    : { status: "empty" };
}

export async function stillCurrent(db: Db, link: Link) {
  if (link.until <= Date.now()) return false;
  // Consultas independentes por requisição, sem cache entre acessos.
  const sessionHash = await digest(link.session);
  const [row, enabled, closed] = await Promise.all([
    latest(db, link.ownerId),
    active(db, link.ownerId),
    db
      .from("audit_logs")
      .select("id")
      .eq("entity_type", scope)
      .eq("entity_id", link.ownerId)
      .eq("event", "closed")
      .is("actor_id", null)
      .eq("request_id", sessionHash)
      .limit(1)
      .maybeSingle(),
  ]);
  if (closed.error) throw Error("Auditoria indisponível");
  if (!enabled || closed.data || row?.id !== link.generation) return false;
  const hit = await inspect(row, link.ownerId);
  return (
    !!hit &&
    hit.until >= link.until &&
    hit.calendarOnly === !!link.calendarOnly &&
    link.until > Date.now()
  );
}

export async function resolve(db: Db, code: string, secret: string) {
  if (!hex64.test(secret)) return null;
  const hash = await digest(secret);
  const r = await db
    .from("audit_logs")
    .select(linkFields)
    .eq("id", index(hash))
    .is("actor_id", null)
    .eq("entity_type", scope)
    .eq("event", "issued")
    .maybeSingle();
  if (r.error) throw Error("Auditoria indisponível");
  const ownerId = r.data?.entity_id;
  if (
    !ownerId ||
    !r.data?.request_id ||
    !equal(hash, r.data.request_id) ||
    (await ownerPortalCode(ownerId)) !== code
  )
    return null;
  const verified = await inspect(r.data, ownerId);
  if (!verified || !equal(verified.secret, secret)) return null;
  const link = {
    ownerId,
    code,
    generation: verified.generation,
    ...(verified.calendarOnly ? { calendarOnly: true as const } : {}),
    session: crypto.randomUUID().replaceAll("-", ""),
    until: Math.min(verified.until, Date.now() + 30 * 60 * 1000),
  };
  return (await stillCurrent(db, link)) ? link : null;
}

export async function seal(link: Link) {
  const payload = link.generation + "." + link.until + "." + link.session;
  return payload + "." + (await derive("session", link.code + "." + payload));
}
export async function resume(db: Db, code: string, value: string): Promise<Link | null> {
  const m =
    /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.(\d{13})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(
      value,
    );
  if (
    !m ||
    Number(m[2]) <= Date.now() ||
    !equal(m[4]!, await derive("session", code + "." + m[1] + "." + m[2] + "." + m[3]))
  )
    return null;
  const r = await db
    .from("audit_logs")
    .select(linkFields)
    .eq("id", m[1]!)
    .eq("entity_type", scope)
    .is("actor_id", null)
    .eq("event", "issued")
    .maybeSingle();
  if (r.error) throw Error("Auditoria indisponível");
  const ownerId = r.data?.entity_id;
  if (!ownerId || (await ownerPortalCode(ownerId)) !== code) return null;
  const verified = await inspect(r.data, ownerId);
  if (!verified) return null;
  const link = {
    ownerId,
    code,
    generation: m[1]!,
    session: m[3]!,
    until: Number(m[2]),
    ...(verified.calendarOnly ? { calendarOnly: true as const } : {}),
  };
  return (await stillCurrent(db, link)) ? link : null;
}
export async function audit(
  db: Db,
  link: Link,
  event: "opened" | "calendar" | "download_attempt" | "download" | "closed",
) {
  const r = await db.from("audit_logs").insert({
    actor_id: null,
    entity_id: link.ownerId,
    entity_type: scope,
    event,
    request_id: event === "closed" ? await digest(link.session) : null,
    metadata: { generation: link.generation },
  });
  if (r.error) throw Error("Auditoria indisponível");
}

// A tentativa é confirmada antes de conferir o CPF. Mesmo em workers distintos
// no máximo as cinco primeiras transações da janela podem prosseguir.
export async function permit(
  db: Db,
  link: Link,
  event: "opened" | "calendar" | "download_attempt",
) {
  const max = event === "download_attempt" ? 5 : 30;
  const cutoff = new Date(
    Date.now() - (event === "download_attempt" ? 900 : 60) * 1000,
  ).toISOString();
  const count = async () => {
    const r = await db
      .from("audit_logs")
      .select("id", { head: true, count: "exact" })
      .eq("entity_type", scope)
      .eq("entity_id", link.ownerId)
      .eq("event", event)
      .is("actor_id", null)
      .gte("created_at", cutoff);
    if (r.error || r.count === null) throw Error("Auditoria indisponível");
    return r.count;
  };
  if ((await count()) >= max) return false;
  await audit(db, link, event);
  const current = await count();
  return current > 0 && current <= max;
}
