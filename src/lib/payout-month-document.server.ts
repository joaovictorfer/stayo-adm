import { incidentMatches, incidentTotals } from "./payout-incidents";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { propertyLabel } from "./property-label";
import {
  FEE_NETTED_MARKER,
  isPayoutUnavailable,
  payoutFee,
  reservationAdminPercent,
  STATEMENT_EXCLUDED_MARKER,
} from "./payout-statement";
import { hasCurrentFinanceContract } from "./finance-contract-version";
import { checkPayoutLink, gate, listAll } from "./stayo-central/sync.server";
import { validateReservationList } from "./stayo-central/sync-support";
import { channelOf } from "./stayo-central/payout-channel";
import { appendRevision, readRevision } from "./payout-archive.server";
import {
  calculateClosing,
  formSchema,
  initialForm,
  reconcileForm,
  reportSchema,
  selectionSchema,
  sourceSchema,
  type ClosingInput,
  type MonthSource,
} from "./payout-month-document";

type Db = SupabaseClient<Database>;
type Key = z.infer<typeof selectionSchema>;
export const archiveSchema = z
  .object({
    actor: z.string().uuid(),
    at: z.string().datetime(),
    action: z.enum(["save", "close", "reopen"]),
    source: sourceSchema,
    form: formSchema,
    report: reportSchema.nullable(),
    versions: z.array(z.number().int().positive()),
  })
  .strict();
type Archive = z.infer<typeof archiveSchema>;
const conflict = "Os dados mudaram. Recarregue o mês antes de continuar.";
const end = (month: string) => {
  const last = new Date(month + "-01T00:00:00Z");
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return last.toISOString().slice(0, 10);
};
const fingerprint = async (s: MonthSource) => {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
};
const receiptFields = z.object({
  closing_received_cents: z.number().int().nonnegative().nullish(),
  closing_receipt_stale: z.boolean().nullish(),
  closing_receipt_revision: z.number().int().nullish(),
});

// Only this server projection can supply the basis. Never archive unfiltered notes,
// bank data, guest identifiers, documents, API responses or expense descriptions.
export async function sourceFor(db: Db, { implementationId, month }: Key) {
  const start = month + "-01",
    to = end(month);
  const [project, terms, rows, expenses, transfers, pix] = await Promise.all([
    db
      .from("implementation_projects")
      .select("id,nickname,code,unit,tower,condominium_name,owner_id,core_property_id,status")
      .eq("id", implementationId)
      .single(),
    db
      .from("implementation_contract_conditions")
      .select("administration_fee,payout_mode")
      .eq("implementation_id", implementationId)
      .maybeSingle(),
    db
      .from("payout_statement_rows")
      .select("*", { count: "exact" })
      .eq("implementation_id", implementationId)
      .gte("checkin_date", start)
      .lte("checkin_date", to)
      .order("checkin_date")
      .order("id"),
    db
      .from("property_expenses")
      .select("id,occurred_on,amount_cents,charged_to_owner,category", { count: "exact" })
      .eq("implementation_id", implementationId)
      .gte("occurred_on", start)
      .lte("occurred_on", to)
      .order("id"),
    db
      .from("payout_transfers")
      .select("id,competence,amount_cents,paid_on,method", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("competence", month)
      .order("id"),
    db
      .from("payout_payment_requests")
      .select("id")
      .eq("implementation_id", implementationId)
      .eq("competence", month)
      .is("transfer_id", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1),
  ]);
  const projectRow = project.data;
  if (
    project.error ||
    !projectRow?.core_property_id ||
    terms.error ||
    pix.error ||
    !pix.data ||
    [rows, expenses, transfers].some(
      (result) => result.error || !result.data || result.count !== result.data.length,
    )
  )
    throw new Error("Leitura incompleta do fechamento.");
  const source = sourceSchema.parse({
    implementationId,
    month,
    property: propertyLabel(projectRow),
    owner: projectRow.owner_id,
    core: projectRow.core_property_id,
    status: projectRow.status,
    fee: payoutFee(terms.data?.administration_fee),
    mode: terms.data?.payout_mode ?? null,
    expenses: expenses.data,
    transfers: transfers.data,
    pixOpen: pix.data.length > 0,
    rows: rows.data?.map((r) => {
      if (
        r.implementation_id !== implementationId ||
        !r.updated_at ||
        !r.missing_amounts ||
        !r.checkin_date?.startsWith(month) ||
        !["stayo", "platform_auto"].includes(r.payout_flow ?? "")
      )
        throw new Error("Reserva incompleta.");
      const issues = r.missing_amounts;
      const special = receiptFields.parse(r);
      const item = !!r.closing_kind && r.closing_kind !== "note";
      const paid = r.owner_direct_cents ?? 0;
      const hasCredit = paid > 0 || special.closing_received_cents != null;
      const unknown = issues.some((k) =>
        ["owner_direct", "payout_pending", "payout_flow_pending", "classify:owner_direct"].includes(
          k,
        ),
      );
      const direct = hasCredit
        ? paid || special.closing_received_cents
        : item
          ? 0
          : unknown ||
              r.payout_flow === "platform_auto" ||
              (!terms.data?.payout_mode && r.channel === "airbnb")
            ? null
            : 0;
      const excluded = !!r.notes?.includes(STATEMENT_EXCLUDED_MARKER);
      return {
        id: r.id,
        origin: r.central_reservation_id,
        parent: r.closing_source,
        item,
        revision: JSON.stringify([
          r.updated_at,
          r.closing_revision,
          special.closing_receipt_revision ?? 0,
        ]),
        code: /^RSV-\d{1,12}$/.test(r.reservation_code ?? "") ? r.reservation_code : "",
        channel: item ? r.closing_kind : channelOf(r.channel),
        arrival: r.checkin_date,
        departure: r.checkout_date,
        pct: reservationAdminPercent(r, null),
        gross: r.gross_cents,
        cleaning: r.cleaning_cents,
        platform: r.platform_fee_cents,
        netted: !!r.notes?.includes(FEE_NETTED_MARKER),
        excluded,
        direct,
        fixed: hasCredit || item,
        issues: issues.filter((k) =>
          /^(classify:)?(gross|platform_fee|cleaning|owner_direct|inconsistent|payout_pending|payout_flow_pending)$/.test(
            k,
          ),
        ),
        pendingIdentity:
          issues.includes("identity_pending") ||
          (!item && (!r.guest_name?.trim() || /^h[óo]spede stays$/i.test(r.guest_name.trim()))),
        locked:
          !!special.closing_receipt_stale ||
          !!(paid && special.closing_received_cents) ||
          !!(r.notes?.includes("[admin-pct:") && reservationAdminPercent(r, null) === null) ||
          !!(r.central_reservation_id && !hasCurrentFinanceContract(r)) ||
          isPayoutUnavailable(r) ||
          issues.some(
            (k) =>
              !/^(classify:)?(identity_pending|gross|platform_fee|cleaning|owner_direct|inconsistent|payout_pending|payout_flow_pending)$/.test(
                k,
              ),
          ),
      };
    }),
  });
  // Campos de apresentação ficam fora da base imutável e da validação do Pix.
  return {
    source,
    projectRow,
    ledger: {
      expenses: (expenses.data ?? [])
        .filter((e) => e.charged_to_owner && e.occurred_on.startsWith(month))
        .map((e) => ({
          id: e.id,
          occurred_on: e.occurred_on,
          amount_cents: e.amount_cents,
          charged_to_owner: true,
          category: ["manutencao", "compras", "taxas", "implantacao"].includes(e.category)
            ? e.category
            : "outro",
        })),
      transfers: (transfers.data ?? [])
        .filter((t) => t.competence === month)
        .map((t) => ({
          competence: t.competence,
          amount_cents: t.amount_cents,
          paid_on: t.paid_on ?? "",
          method: ["pix", "ted", "transferencia", "dinheiro"].includes(t.method)
            ? t.method
            : "outro",
        })),
    },
  };
}
export async function verifyBookings(source: MonthSource, raw: unknown[]) {
  validateReservationList(raw, source.core);
  const active = raw.filter((b) => !b.is_block && b.status !== "cancelled");
  const expected = new Set(active.map((b) => b.id));
  for (const b of active) {
    const matches = source.rows.filter((r) => r.origin === b.id && !r.item);
    const row = matches[0];
    const code = b.reservation_code ?? b.external_reservation_id;
    if (
      matches.length !== 1 ||
      !row ||
      b.status === "pending" ||
      b.checkin_date !== row.arrival ||
      b.checkout_date !== row.departure ||
      (b.channel && channelOf(b.channel) !== row.channel) ||
      (code && row.code && code !== row.code)
    )
      throw new Error("Confira as datas, o imóvel e as reservas no Guia.");
    if (row.excluded && !source.rows.some((r) => r.item && r.parent === row.id))
      throw new Error("Reserva ativa fora do cálculo. Revise a importação.");
  }
  if (
    source.rows.some(
      (r) =>
        !r.item &&
        !r.excluded &&
        ((r.origin && !expected.has(r.origin)) ||
          (!r.origin && r.code && active.some((b) => b.reservation_code === r.code))),
    )
  )
    throw new Error("Há reservas divergentes ou duplicadas.");
}

async function load(db: Db, key: Key, version?: number) {
  const http = await gate({ supabase: db });
  const [current, stored] = await Promise.all([
    sourceFor(db, key),
    readRevision(db, key.implementationId, key.month, version),
  ]);
  const doc = stored ? archiveSchema.parse(stored.payload) : null;
  const { source } = current;
  if (
    doc &&
    (doc.source.implementationId !== key.implementationId ||
      doc.source.month !== key.month ||
      doc.source.core !== source.core ||
      (doc.source.owner !== source.owner && (doc.report || doc.source.owner !== null)) ||
      (doc.report && (doc.report.month !== key.month || doc.report.version !== stored?.revision)))
  )
    throw new Error("O vínculo mudou. Confira o responsável antes de continuar.");
  return {
    ...current,
    http,
    doc,
    revision: stored?.revision ?? 0,
    basis: await fingerprint(source),
  };
}

type Unit = {
  id: string;
  code: string;
  owner_id: string | null;
  core_property_id: string | null;
  condominium_name: string | null;
  unit: string | null;
  tower: string | null;
  nickname: string | null;
};
const normalized = (value: string | null) =>
  value
    ?.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ") ?? "";
// A proposal on another implementation is only a hint. No linking or auto-approval.
export function matchingProposalUnits(target: Unit, projects: Unit[]) {
  return projects.filter((p) => {
    if (!target.owner_id || p.owner_id !== target.owner_id) return false;
    if (p.id === target.id) return p.core_property_id === target.core_property_id;
    if (p.core_property_id) return false;
    const address = (r: Unit) => [
      normalized(r.condominium_name).replace(/^RESIDENCIAL /, ""),
      normalized(r.tower).replace(/^TORRE /, ""),
      normalized(r.unit),
      normalized(r.nickname),
    ];
    const a = address(target),
      b = address(p);
    return a.every((field, i) => !!field && field === b[i]);
  });
}
async function acceptedRate(db: Db, target: Unit) {
  if (!target.owner_id) return null;
  const {
    data: projects,
    error,
    count,
  } = await db
    .from("implementation_projects")
    .select("id,code,owner_id,core_property_id,condominium_name,unit,tower,nickname", {
      count: "exact",
    })
    .eq("owner_id", target.owner_id);
  if (error || !projects || count !== projects.length) return null;
  const candidates = matchingProposalUnits(target, projects);
  if (!candidates.length) return null;
  const proposals = await db
    .from("proposals")
    .select(
      "implementation_id,scoped:snapshot->>implementationId,pct:snapshot->contractConditions->>administrationFee",
      { count: "exact" },
    )
    .eq("status", "accepted")
    .not("accepted_at", "is", null)
    .in(
      "implementation_id",
      candidates.map((p) => p.id),
    );
  const value = proposals.data?.[0];
  if (
    proposals.error ||
    proposals.count !== 1 ||
    !value ||
    value.scoped !== value.implementation_id
  )
    return null;
  const p = candidates.find((c) => c.id === value.implementation_id);
  const fee = payoutFee(value.pct);
  return p && fee !== null && Math.round(fee * 100) / 100 === fee ? { fee, code: p.code } : null;
}

export async function readMonthDocument(db: Db, key: Key) {
  const { source, doc, revision, basis, projectRow, ledger } = await load(db, key);
  const changed = !!doc && (await fingerprint(doc.source)) !== basis;
  return {
    revision,
    basis,
    suggestion:
      source.fee === null && !doc?.report
        ? await acceptedRate(db, projectRow).catch(() => null)
        : null,
    ledger: doc?.report ? null : ledger,
    source: doc?.report ? doc.source : source,
    form: doc
      ? doc.report
        ? doc.form
        : reconcileForm(doc.source, doc.form, source)
      : initialForm(source),
    report: doc?.report ?? null,
    versions: doc?.versions ?? [],
    changed,
    protected: source.pixOpen || !!source.transfers.length,
  };
}
export async function readClosedDocument(db: Db, key: Key, version: number) {
  const { doc } = await load(db, key, version);
  if (!doc?.report) throw new Error("Versão indisponível.");
  return doc.report;
}
/** A via atual pode mostrar baixas posteriores sem reescrever o fechamento.
 * O histórico e uma origem divergente exibem somente o que foi arquivado. */
export async function readClosedPdf(db: Db, key: Key, version: number, historical: boolean) {
  const { doc, source, ledger } = await load(db, key, historical ? version : undefined);
  if (!doc?.report || doc.action !== "close" || doc.report.version !== version)
    throw new Error("Versão indisponível.");
  const current =
    !historical &&
    !doc.source.transfers.length &&
    (await fingerprint({ ...source, pixOpen: doc.source.pixOpen, transfers: [] })) ===
      (await fingerprint(doc.source));
  return {
    report: doc.report,
    owner: doc.source.owner,
    historical: !current,
    ledger: current
      ? ledger
      : {
          expenses: doc.source.expenses
            .filter((e) => e.charged_to_owner && e.occurred_on.startsWith(key.month))
            .map((e) => ({ ...e, category: "" })),
          transfers: doc.source.transfers
            .filter((t) => t.competence === key.month)
            .map((t) => ({
              competence: key.month,
              amount_cents: t.amount_cents,
              paid_on: "",
              method: "",
            })),
        },
  };
}

export async function saveMonthDocument(db: Db, actor: string, input: ClosingInput) {
  const key = selectionSchema.parse({
    implementationId: input.implementationId,
    month: input.month,
  });
  const { source, projectRow, doc, revision, basis, http } = await load(db, key);
  if (
    input.revision !== revision ||
    input.basis !== basis ||
    source.pixOpen ||
    source.transfers.length ||
    !!doc?.report !== (input.action === "reopen")
  )
    throw new Error(conflict);
  const form =
    input.action === "reopen" && doc ? reconcileForm(doc.source, doc.form, source) : input.form;
  // Old clients cannot silently drop a case. A vanished booking stays visible
  // in the draft, but cannot be reassigned to another row or closed.
  const cases = form.incidents ?? [];
  const prior = doc?.form.incidents ?? [];
  if (
    !source.owner &&
    cases.some(
      (r) =>
        r.resolved || r.evidence || r.authorized || r.entitlement !== null || r.received !== null,
    )
  )
    throw new Error("Vincule o proprietário antes de validar o acerto.");
  if (
    prior.some(
      (old) =>
        !cases.some(
          (r) =>
            r.rowId === old.rowId &&
            r.implementationId === old.implementationId &&
            r.code === old.code &&
            r.arrival === old.arrival &&
            r.departure === old.departure &&
            (!old.destinationId || old.destinationId === r.destinationId),
        ),
    )
  )
    throw new Error(conflict);
  for (const r of cases) {
    if (!incidentMatches(r, source) && (!prior.some((old) => old.rowId === r.rowId) || r.resolved))
      throw new Error(conflict);
    if (r.destinationId) {
      const target = await db
        .from("implementation_projects")
        .select("id,core_property_id,owner_id")
        .eq("id", r.destinationId)
        .single();
      if (
        target.error ||
        target.data?.id !== r.destinationId ||
        !target.data.core_property_id ||
        target.data.core_property_id === source.core ||
        (r.resolved && !target.data.owner_id)
      )
        throw new Error(conflict);
    }
  }
  const result = calculateClosing(source, form);
  const at = new Date().toISOString();
  const next: Archive = {
    actor,
    at,
    action: input.action,
    source,
    form,
    report: null,
    versions: [...(doc?.versions ?? [])],
  };
  if (input.action === "close") {
    if (result.errors.length || result.blockers.length)
      throw new Error("Confira os campos pendentes.");
    await checkPayoutLink(http, projectRow);
    await verifyBookings(
      source,
      await listAll(http, "reservations", {
        property_id: source.core,
        checkin_from: key.month + "-01",
        checkin_to: end(key.month),
      }),
    );
    if ((await fingerprint((await sourceFor(db, key)).source)) !== basis) throw new Error(conflict);
    next.versions.push(revision + 1);
    next.report = {
      property: source.property,
      month: source.month,
      version: revision + 1,
      closedAt: at,
      lines: result.lines,
      expenses: result.expenses,
      transfers: result.transfers,
      balance: result.balance,
      preliminary: result.warnings.length > 0,
    };
  }
  return appendRevision(db, key.implementationId, key.month, revision, archiveSchema.parse(next));
}

// The old audit remains the only payment gate. Attach document status solely to
// the administrative list. Never replace the payment balance with an edited PDF.
export async function withDocumentStatus<T extends { implementationId: string }>(
  db: Db,
  month: string,
  audits: T[],
) {
  const { mapSyncPool } = await import("./stayo-central/sync-support");
  const index = await db.storage.from("payout-receipts").list("statements", { limit: 500 });
  if (index.error || !index.data) throw new Error("Histórico indisponível.");
  const scopes = new Set(index.data.map((d) => d.name));
  return mapSyncPool(audits, async (row) => {
    let documentStatus: NonNullable<
      import("./payout-audit").PropertyAudit["documentStatus"]
    > | null = null;
    if (index.data.length >= 500 || scopes.has(row.implementationId)) {
      try {
        const stored = await readRevision(db, row.implementationId, month);
        if (stored) {
          const snapshot = archiveSchema.parse(stored.payload);
          const r = snapshot.report;
          const link = await db
            .from("implementation_projects")
            .select("core_property_id,owner_id")
            .eq("id", row.implementationId)
            .single();
          if (
            link.error ||
            !link.data ||
            (snapshot.source.owner !== link.data.owner_id &&
              (snapshot.source.owner !== null || !!r)) ||
            snapshot.source.core !== link.data.core_property_id ||
            snapshot.source.implementationId !== row.implementationId ||
            snapshot.source.month !== month
          )
            throw new Error("Vínculo pendente.");
          const cases = snapshot.form.incidents ?? [];
          documentStatus = {
            ...(cases.length ? { incidents: incidentTotals(cases) } : {}),
            label: r
              ? "Fechado · v" + r.version + (r.preliminary ? " · PDF parcial" : "")
              : cases.length
                ? "Conferir ocorrências · " + cases.length
                : "Rascunho salvo",
            balance: r?.balance ?? null,
            closed: !!r,
          };
        }
      } catch {
        documentStatus = { label: "Histórico a conferir", balance: null, closed: false };
      }
    }
    return { ...row, documentStatus };
  });
}
