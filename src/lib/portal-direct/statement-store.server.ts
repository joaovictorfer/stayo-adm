import { z } from "zod";
import { ownerSessionId } from "../owner-portal-eligibility";
import { complete, revision, type Db } from "./assignment-store.server";
import {
  itemsSchema,
  isReceipt,
  monthSchema,
  type StatementCommand,
  type StatementItem,
} from "./statement-contract";

const entity = "owner_statement_v1";
const envelope = z
  .object({
    by: ownerSessionId,
    step: z.number().int().positive().safe(),
    nonce: z.string().length(16),
    box: z.string().min(20),
  })
  .strict();
const decision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), items: itemsSchema }).strict(),
  z.object({ action: z.literal("approve"), itemId: ownerSessionId }).strict(),
  z.object({ action: z.literal("release") }).strict(),
]);
type Decision = z.infer<typeof decision>;
export type StatementScope = {
  grant: string;
  ref: string;
  label: string;
  start: string;
  end: string | null;
};
const enc = new TextEncoder();
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pack = (x: Uint8Array) => btoa(Array.from(x, (n) => String.fromCharCode(n)).join(""));
const uuid = (s: string) =>
  [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20, 32)].join("-");
const version = (ref: string, month: string, n: number) => revision(entity, ref, month, n);
// audit_logs é visível para administração. Somente decisões do serviço, com
// conteúdo cifrado e autenticado, sem valores ou descrições em texto aberto.
// A geração e a decisão de vínculo integram a referência de cada publicação.
async function getKey() {
  const root = process.env["STAYO_OWNER_PORTAL_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!root || root.length < 32 || root.startsWith("sb_publishable_"))
    throw Error("Proteção indisponível");
  const source = await crypto.subtle.importKey("raw", enc.encode(root), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("stayo/adm/owner-direct/v1"),
      info: enc.encode(entity),
    },
    source,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
function binding(ref: string, month: string, step: number, by: string) {
  return enc.encode(JSON.stringify([entity, ref, month, step, by]));
}

export function validDates(
  items: StatementItem[],
  month: string,
  scope: StatementScope,
  today: string,
) {
  return items.every(({ kind, date }) => {
    const payment = isReceipt(kind);
    return (
      date >= scope.start &&
      (!scope.end || date <= scope.end) &&
      (payment ? date >= month + "-01" : date.slice(0, 7) === month) &&
      (kind === "forecast" || date <= today)
    );
  });
}
export async function journal(db: Db, scope: StatementScope, month: string) {
  const { grant, ref } = scope;
  const raw = complete(
    await db
      .from("audit_logs")
      .select("id,metadata,event,created_at", { count: "exact" })
      .eq("entity_type", entity)
      .eq("entity_id", grant)
      .eq("request_id", month)
      .is("actor_id", null),
  );
  const rows = raw
    .map((row) => ({ ...row, meta: envelope.parse(row.metadata) }))
    .sort((a, b) => a.meta.step - b.meta.step);
  const key = await getKey();
  const events = await Promise.all(
    rows.map(async (row, i) => {
      const { by, step, nonce, box } = row.meta;
      const digest = await version(ref, month, step);
      if (step !== i + 1 || row.id !== uuid(digest)) throw Error("Histórico incompleto");
      const clear = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes(nonce), additionalData: binding(ref, month, step, by) },
        key,
        bytes(box),
      );
      const value = decision.parse(JSON.parse(new TextDecoder().decode(clear)));
      if (value.action !== row.event) throw Error("Decisão inválida");
      return { value, by, created: row.created_at, digest };
    }),
  );
  let items: StatementItem[] = [];
  const approved = new Set<string>();
  let released: { items: StatementItem[]; publishedAt: string; digest: string } | null = null;
  let published = false;
  let author: string | undefined;
  for (const { value, by, created, digest } of events) {
    if (value.action === "save") {
      author = by;
      items = value.items;
      approved.clear();
      published = false;
    } else {
      if (published || !items.length || author !== by) throw Error("Decisão sem minuta");
      if (value.action === "approve") {
        if (
          !items.some((x) => x.id === value.itemId && x.kind !== "pending") ||
          approved.has(value.itemId)
        )
          throw Error("Aprovação inválida");
        approved.add(value.itemId);
      } else {
        if (approved.size !== items.length) throw Error("Aprovação incompleta");
        published = true;
        released = { items, publishedAt: created, digest };
      }
    }
  }
  return {
    version: await version(ref, month, rows.length),
    step: rows.length,
    items,
    approved: [...approved],
    released,
    published,
    author,
  };
}

export async function appendDecision(
  db: Db,
  scope: StatementScope,
  actor: string,
  step: number,
  cmd: Exclude<StatementCommand, { action: "load" }>,
) {
  const value: Decision =
    cmd.action === "save"
      ? { action: "save", items: cmd.items }
      : cmd.action === "approve"
        ? { action: "approve", itemId: cmd.itemId }
        : { action: "release" };
  const { month } = cmd;
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: binding(scope.ref, month, step, actor) },
    await getKey(),
    enc.encode(JSON.stringify(value)),
  );
  // Mesmo próximo id para dois escritores concorrentes. O perdedor recarrega a versão.
  const { error } = await db.from("audit_logs").insert({
    id: uuid(await version(scope.ref, month, step)),
    actor_id: null,
    entity_type: entity,
    entity_id: scope.grant,
    request_id: month,
    event: value.action,
    metadata: { step, by: actor, nonce: pack(nonce), box: pack(new Uint8Array(box)) },
  });
  if (error?.code === "23505") return false;
  if (error) throw Error("Decisão não registrada");
  return true;
}

// Índice mínimo. Não lê o conteúdo financeiro nem acessa CPF na abertura.
export async function statementIndex(db: Db, targets: StatementScope[]) {
  if (!targets.length) return [];
  const rows = complete(
    await db
      .from("audit_logs")
      .select("id,entity_id,request_id,metadata", { count: "exact" })
      .eq("entity_type", entity)
      .eq("event", "release")
      .is("actor_id", null)
      .in(
        "entity_id",
        targets.map((t) => t.grant),
      ),
  );
  const selected = new Map<
    string,
    { step: number; ref: string; propertyRef: string; label: string; competence: string }
  >();
  for (const row of rows) {
    const target = targets.find((t) => t.grant === row.entity_id);
    if (!target) throw Error("Fora do vínculo");
    const { step } = envelope.parse(row.metadata);
    const competence = monthSchema.parse(row.request_id);
    const ref = await version(target.ref, competence, step);
    if (row.id !== uuid(ref)) throw Error("Versão inválida");
    const key = target.ref + competence;
    if ((selected.get(key)?.step ?? 0) < step)
      selected.set(key, { step, ref, propertyRef: target.ref, label: target.label, competence });
  }
  return [...selected.values()].map(({ ref, propertyRef, label, competence }) => ({
    ref,
    propertyRef,
    label,
    competence,
  }));
}
