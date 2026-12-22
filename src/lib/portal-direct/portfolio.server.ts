import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../integrations/supabase/types";
import { isInverted, isWithheld } from "./guide-scope";
import { hashToken } from "../api/token-hash";
import { isValidCpf, normalizeDocument } from "../owner-form-validation";
import { ownerSessionId } from "../owner-portal-eligibility";
import { publishedMonths, renderPublishedMonth } from "./report.server";

type Db = SupabaseClient<Database>;
type Property = { ref: string; label: string };
type Report = Property & { propertyRef: string; competence: string };
type Portfolio = { properties: Property[]; reviewing: boolean; reports: Report[] };
export type CalendarTarget = {
  ref: string;
  propertyId: string;
  subject: string;
  revision: string;
};
const validId = (id: unknown) => ownerSessionId.safeParse(id).success;
const hash = (...parts: unknown[]) => hashToken(JSON.stringify(["owner-direct:v1", ...parts]));

function complete<T>(response: { data: T[] | null; count: number | null; error: unknown }) {
  if (response.error || !response.data || response.count !== response.data.length)
    throw new Error("Consulta de carteira incompleta.");
  return response.data;
}

export function validCpf(value: string | null): value is string {
  return (
    typeof value === "string" &&
    /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(value) &&
    isValidCpf(value)
  );
}

export async function matchesCpf(db: Db, ownerId: string, cpf: string) {
  if (!validCpf(cpf)) return false;
  // Nunca enviar o documento como filtro de URL nem delegar sua validação ao cliente.
  const { data, error } = await db
    .from("owner_records")
    .select("id,document,lifecycle_status")
    .eq("id", ownerId)
    .maybeSingle();
  if (
    error ||
    data?.id !== ownerId ||
    data.lifecycle_status !== "ativo" ||
    !validCpf(data.document)
  )
    return false;
  const a = normalizeDocument(cpf);
  const b = normalizeDocument(data.document);
  let diff = 0;
  for (let i = 0; i < 11; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const totals = [
  "competence",
  "total",
  "ownerTotal",
  "airbnbReceived",
  "expenses",
  "transferred",
  "closingAmount",
  "balance",
];
const batch = 6;
type Publication = Pick<
  Database["public"]["Tables"]["owner_workspace_links"]["Row"],
  "id" | "implementation_id" | "owner_id" | "created_at" | "expires_at" | "revoked_at"
> &
  Record<string, unknown>;

// A coluna JSON também contém pessoas e histórico. Extrair campos escalares
// pelo PostgREST sem transportar o JSON completo, as reservas ou o token_hash.
async function publication(db: Db, ownerId: string, id: string, code: string, changed: number) {
  const months: Record<string, unknown>[] = [];
  let version: string | undefined;
  for (let offset = 0; ; offset += batch) {
    const columns = Array.from({ length: batch }, (_, i) =>
      totals.map((field) => `m${i}_${field}:snapshot->months->${offset + i}->${field}`).join(","),
    );
    const selection = [
      "id,implementation_id,owner_id,created_at,expires_at,revoked_at",
      "project:snapshot->implementationId,code:snapshot->code,stamp:snapshot->publishedAt,situation:snapshot->situation",
      ...columns,
    ].join(",");
    const query = await db
      .from("owner_workspace_links")
      .select(selection, { count: "exact" })
      .eq("owner_id", ownerId)
      .eq("implementation_id", id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .returns<Publication[]>();
    const rows = complete(query);
    const row = rows[0];
    if (!row) return offset ? "review" : null;
    const stamp = row["stamp"];
    const now = Date.now();
    if (
      rows.length !== 1 ||
      !validId(row.id) ||
      row.owner_id !== ownerId ||
      row.implementation_id !== id ||
      row.revoked_at !== null ||
      !(Date.parse(row.expires_at) > now) ||
      row["project"] !== id ||
      row["code"] !== code ||
      row["situation"] !== "operacao" ||
      typeof stamp !== "string" ||
      !(
        changed <= Date.parse(stamp) &&
        Date.parse(stamp) <= Date.parse(row.created_at) &&
        Date.parse(row.created_at) <= now
      )
    )
      return "review";
    const revision = await hash(row.id, row.created_at, row.expires_at, stamp);
    if (version && version !== revision) return "review";
    version = revision;
    let ended = false;
    for (let i = 0; i < batch; i++) {
      const values = totals.map((field) => row[`m${i}_${field}`]);
      if (values.every((v) => v === null)) {
        ended = true;
        continue;
      }
      if (ended || values.some((v) => v === undefined) || typeof values[0] !== "string")
        return "review";
      months.push(Object.fromEntries(totals.map((field, j) => [field, values[j]])));
    }
    if (ended) {
      return {
        version,
        expires: Date.parse(row.expires_at),
        snapshot: { implementationId: id, code, publishedAt: stamp, months },
      };
    }
  }
}

async function load(
  db: Db,
  ownerId: string,
  generation: string,
  wanted?: string,
  calendarOnly = false,
) {
  const targets: CalendarTarget[] = [];
  const portfolio: Portfolio = { properties: [], reviewing: false, reports: [] };
  let download: { expires: number; render: () => Promise<Uint8Array> } | null = null;
  if (!validId(ownerId) || !generation) throw new Error("Acesso indisponível.");
  const [{ data: owner, error }, projectRows] = await Promise.all([
    db
      .from("owner_records")
      .select("id,core_owner_id,lifecycle_status,updated_at")
      .eq("id", ownerId)
      .maybeSingle(),
    db
      .from("implementation_projects")
      .select(
        "id,owner_id,code,unit,core_owner_id,core_property_id,status,operational_status,updated_at",
        { count: "exact" },
      )
      .eq("owner_id", ownerId)
      .order("code"),
  ]);
  if (error || owner?.id !== ownerId || !["ativo", "prospect"].includes(owner.lifecycle_status))
    throw new Error("Cadastro indisponível.");
  const subject = owner.core_owner_id;
  const projects = complete(projectRows);
  if (projects.some((p) => !validId(p.id) || p.owner_id !== ownerId))
    throw new Error("Vínculo inválido.");
  const ids = projects.map((p) => p.id);
  const propertyIds = projects.flatMap((p) => (p.core_property_id ? [p.core_property_id] : []));
  const [partyRows, ownerRows, linkedRows] = await Promise.all([
    db
      .from("implementation_owners")
      .select("id,implementation_id,owner_id,role", { count: "exact" })
      .or(
        `owner_id.eq.${ownerId}` + (ids.length ? `,implementation_id.in.(${ids.join(",")})` : ""),
      ),
    subject
      ? db
          .from("owner_records")
          .select("id,core_owner_id", { count: "exact" })
          .eq("core_owner_id", subject)
      : null,
    propertyIds.length
      ? db
          .from("implementation_projects")
          .select("id,core_property_id", { count: "exact" })
          .in("core_property_id", propertyIds)
      : null,
  ]);
  const parties = complete(partyRows);
  const owners = ownerRows ? complete(ownerRows) : [];
  const linked = linkedRows ? complete(linkedRows) : [];
  if (parties.some((o) => !ids.includes(o.implementation_id))) portfolio.reviewing = true;
  const uniqueOwner =
    validId(subject) &&
    owners.length === 1 &&
    owners[0]?.id === ownerId &&
    owners[0]?.core_owner_id === subject;
  for (const p of projects) {
    const participants = parties.filter((o) => o.implementation_id === p.id);
    const matches = linked.filter((x) => x.core_property_id === p.core_property_id);
    if (
      !/^IMP-\d{5}$/.test(p.code) ||
      isInverted(p) ||
      participants.length > 1 ||
      participants.some((o) => o.owner_id !== ownerId || o.role !== "proprietario") ||
      (subject && !uniqueOwner) ||
      (p.core_owner_id && p.core_owner_id !== subject) ||
      (p.core_property_id && (matches.length !== 1 || matches[0]?.id !== p.id))
    ) {
      portfolio.reviewing = true;
      continue;
    }
    if (["cancelado", "nao_convertido"].includes(p.status)) continue;
    const unit = p.unit?.trim().toUpperCase();
    const label =
      unit && /^[A-Z]?\d{1,4}[A-Z]?$/.test(unit) ? p.code + " · Unidade " + unit : p.code;
    const propertyRef = await hash(
      "property",
      generation,
      ownerId,
      p.id,
      p.code,
      p.core_property_id,
    );
    portfolio.properties.push({ ref: propertyRef, label });
    // Uma ficha comercial sem participante explícito não confere acesso financeiro.
    if (
      isWithheld(p) ||
      owner.lifecycle_status !== "ativo" ||
      !uniqueOwner ||
      p.core_owner_id !== subject ||
      !validId(p.core_property_id) ||
      p.status !== "ativo" ||
      p.operational_status !== "operacao" ||
      participants.length !== 1 ||
      !validId(participants[0]?.id)
    ) {
      if (p.status === "ativo" || p.operational_status === "operacao") portfolio.reviewing = true;
      continue;
    }
    if (calendarOnly) {
      if (subject && p.core_property_id) {
        targets.push({
          ref: propertyRef,
          propertyId: p.core_property_id,
          subject,
          revision: await hash(
            "calendar",
            propertyRef,
            subject,
            owner.updated_at,
            p.updated_at,
            participants[0]!.id,
          ),
        });
      }
      continue;
    }
    // O snapshot não versiona os UUIDs do Core. Reter após qualquer alteração
    // posterior da ficha ou do titular até uma nova publicação revisada.
    const changed = Math.max(Date.parse(p.updated_at), Date.parse(owner.updated_at));
    const current = await publication(db, ownerId, p.id, p.code, changed);
    if (!current) continue;
    if (current === "review") {
      portfolio.reviewing = true;
      continue;
    }
    const { snapshot, version, expires } = current;
    const available = publishedMonths(snapshot, p.id, p.code);
    if (available.length !== snapshot.months.length) portfolio.reviewing = true;
    for (const competence of available) {
      const row = snapshot.months.find((m) => m["competence"] === competence);
      const ref = await hash("report", propertyRef, subject, participants[0]?.id, version, row);
      portfolio.reports.push({ ref, propertyRef, label, competence });
      if (ref === wanted)
        download = {
          expires,
          render: () => renderPublishedMonth(snapshot, p.id, p.code, competence),
        };
    }
  }
  return { portfolio, download, targets };
}

// Capacidade do servidor. Sem consulta ao CPF, a relatórios ou ao financeiro.
// Reutiliza os mesmos critérios de identificação da carteira para cada leitura.
export async function calendarScope(db: Db, ownerId: string, generation: string) {
  const { portfolio, targets } = await load(db, ownerId, generation, undefined, true);
  return { refs: portfolio.properties.map((p) => p.ref), targets };
}

export async function directPortfolio(
  db: Db,
  ownerId: string,
  generation: string,
): Promise<Portfolio> {
  return (await load(db, ownerId, generation)).portfolio;
}

export async function directReport(
  db: Db,
  ownerId: string,
  generation: string,
  ref: string,
  cpf: string,
): Promise<Uint8Array | null> {
  try {
    if (!validId(ownerId) || !/^[a-f0-9]{64}$/.test(ref) || !(await matchesCpf(db, ownerId, cpf)))
      return null;
    const { download } = await load(db, ownerId, generation, ref);
    if (!download || download.expires <= Date.now()) return null;
    const pdf = await download.render();
    const verified = await load(db, ownerId, generation, ref);
    if (
      !verified.download ||
      !(await matchesCpf(db, ownerId, cpf)) ||
      verified.download.expires <= Date.now()
    )
      return null;
    return pdf;
  } catch {
    return null;
  }
}
