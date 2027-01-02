import { payoutSnapshot } from "./payout-snapshot";
import { z } from "zod";
import { IDENTITY_PENDING } from "./payout-identity";
import {
  computeStatement,
  reservationSplit,
  closingReceivedCents,
  isClosingItem,
  isStatementExcluded,
  payoutFee,
  type StatementReservation,
  type StatementExpense,
  type StatementTransfer,
} from "./payout-statement";
import { readFinanceContract } from "./stayo-central/finance-contract";
import { channelOf } from "./stayo-central/payout-channel";

type Scoped = { implementation_id: string };
type Booking = {
  id: string;
  property_id: string;
  checkin_date: string;
  checkout_date: string;
  reservation_code: string | null;
  is_block: boolean;
  status: string;
  channel: string | null;
};
type Stored = Scoped &
  StatementReservation & {
    id: string;
    updated_at: string;
    checkout_date: string;
    central_reservation_id: string | null;
    reservation_code: string | null;
    manual_amounts: string[];
    channel: string;
  };
export type FlowRecord = Scoped & {
  id: string;
  competence: string;
  reservation_id: string;
  reservation_updated_at: string;
  owner_id: string;
  core_property_id: string;
};
export type AuditInput = {
  month: string;
  projects: {
    id: string;
    core_property_id: string | null;
    owner_id: string | null;
    status: string;
  }[];
  bookings: Booking[];
  finance: unknown[];
  stored: Stored[];
  rows: (Stored & { closing_source: string | null; guest_name: string })[];
  expenses: (Scoped & StatementExpense)[];
  transfers: (Scoped & StatementTransfer)[];
  conditions: (Scoped & { administration_fee: unknown; payout_mode: string | null })[];
  accountIds: string[];
  confirmations: FlowRecord[];
};
export type AuditState = "import" | "review" | "ready" | "paid" | "empty";
export type PropertyAudit = {
  documentStatus?: {
    incidents?: ReturnType<typeof import("./payout-incidents").incidentTotals>;
    label: string;
    balance: number | null;
    closed: boolean;
  } | null;
  implementationId: string;
  snapshot: string | null;
  cancellations: {
    code: string;
    arrival: string;
    departure: string;
    state: "available" | "recorded" | "protected" | "conflict";
  }[];
  receipts: {
    id: string;
    updated_at: string;
    revision: number;
    limit: number;
    allowCredit: boolean;
  }[];
  unknownIds: string[];
  state: AuditState;
  expected: number;
  matched: number;
  missing: number;
  balance: number | null;
  issues: string[];
  dueDay10: boolean;
  sourceMismatch: boolean;
  flowPending: boolean;
  manual: number;
  reportReady: boolean;
  toConfirm: { id: string; updated_at: string; code: string; arrival: string; departure: string }[];
};
const source = z.object({
  id: z.string(),
  reservation_id: z.string(),
  property: z.object({ id: z.string() }),
  stay: z.object({ checkin_date: z.string(), checkout_date: z.string() }),
  currency: z.literal("BRL"),
  reservation_status: z.string(),
  financial_status: z.string().nullable(),
  payout_mode: z.string(),
  channel: z.string().nullable(),
  channel_observation: z.unknown(),
});
const code = (v: string | null) => (v && /^RSV-[0-9]{1,12}$/.test(v) ? v : "Reserva");
const isFee = (r: StatementReservation) =>
  r.closing_kind === "no_show" || r.closing_kind === "cancellation";
const active = (b: Booking) => !b.is_block && b.status !== "cancelled";
const amountKeys = {
  gross: "gross_cents",
  cleaning: "cleaning_cents",
  platform_fee: "platform_fee_cents",
} as const;
const fields = {
  gross: "Valor bruto",
  cleaning: "Limpeza",
  platform_fee: "Taxa do canal",
} as const;

// Só o resumo sai do servidor. Mesmo o motivo de uma sobreposição pode conter nomes no cálculo interno.
export function auditPortfolio(input: AuditInput): PropertyAudit[] {
  const { month } = input;
  const indexed = new Map(
    input.stored.filter((r) => r.central_reservation_id).map((r) => [r.central_reservation_id, r]),
  );
  const financial = new Map<string, unknown>();
  for (const raw of input.finance) {
    const { id } = source.pick({ id: true }).parse(raw);
    if (financial.has(id)) throw new Error("Recebível repetido.");
    financial.set(id, raw);
  }
  return input.projects.map((p): PropertyAudit => {
    const own = (r: Scoped) => r.implementation_id === p.id;
    const bookings = input.bookings.filter(
      (b) => b.property_id === p.core_property_id && b.checkin_date.startsWith(month),
    );
    const expected = bookings.filter(active);
    const rows = input.rows.filter((r) => own(r) && r.checkin_date.startsWith(month));
    const local = input.stored.filter((r) => own(r) && r.checkin_date.startsWith(month));
    const expenses = input.expenses.filter(own);
    const transfers = input.transfers.filter((t) => own(t) && t.competence === month);
    const conditions = input.conditions.find(own);
    const fee = payoutFee(conditions?.administration_fee);
    const s = computeStatement(month, fee, rows, expenses, transfers);
    const issues = new Set<string>();
    const toConfirm: PropertyAudit["toConfirm"] = [];
    const receipts: PropertyAudit["receipts"] = [];
    const unknownIds: string[] = [];
    let missing = 0,
      matched = 0,
      sourceMismatch = false,
      flowPending = false;
    const fail = (message: string) => {
      sourceMismatch = true;
      issues.add(message);
    };
    const fees = rows.filter(isFee);
    const replacement = (r: Stored) => fees.some((x) => x.closing_source === r.id);
    // Uma taxa avulsa não possui o UUID do Guia. O código só é utilizável
    // quando identifica uma única reserva cancelada na unidade e data corretas.
    // Nunca inferir que houve multa ou que foi recebida a partir do bruto.
    const cancellations: PropertyAudit["cancellations"] = [];
    const verifiedFees = new Set<string>();
    for (const b of bookings) {
      const label = code(b.reservation_code);
      if (b.is_block || b.status !== "cancelled" || label === "Reserva") continue;
      const prior = indexed.get(b.id);
      const matching = input.rows.filter((x) => isFee(x) && x.reservation_code === label);
      const feeRow = matching[0];
      const conflict =
        input.bookings.some((x) => x !== b && x.reservation_code === label) ||
        input.stored.some(
          (r) => r.reservation_code === label && r.central_reservation_id !== b.id,
        ) ||
        (prior &&
          (!own(prior) ||
            prior.reservation_code !== label ||
            prior.checkin_date !== b.checkin_date ||
            prior.checkout_date !== b.checkout_date)) ||
        matching.length > 1 ||
        (feeRow &&
          (!own(feeRow) ||
            feeRow.checkin_date !== b.checkin_date ||
            feeRow.closing_source !== (prior?.id ?? null) ||
            feeRow.missing_amounts?.length ||
            (prior &&
              (prior.payout_flow !== "stayo" ||
                prior.owner_direct_cents !== 0 ||
                prior.missing_amounts?.length ||
                rows.some((r) => r.id === prior.id)))));
      if (conflict) fail(label + " · conferir origem da taxa ou histórico do cancelamento");
      else if (feeRow) verifiedFees.add(feeRow.id);
      cancellations.push({
        code: label,
        arrival: b.checkin_date,
        departure: b.checkout_date,
        state: conflict
          ? "conflict"
          : feeRow
            ? "recorded"
            : prior || transfers.length
              ? "protected"
              : "available",
      });
    }
    for (const item of fees) {
      if (verifiedFees.has(item.id)) continue;
      // O não comparecimento pode ser informado enquanto a reserva permanece
      // confirmada no canal. Nesse caso, exige a ligação com a linha original.
      const original = local.find((r) => item.closing_source === r.id);
      // Uma hospedagem lançada pelo financeiro não tem vínculo com o Guia.
      // Só preserve sua substituição se a mesma referência não veio do App.
      if (
        original &&
        original.central_reservation_id === null &&
        original.checkin_date === item.checkin_date &&
        original.reservation_code === item.reservation_code &&
        !input.bookings.some((b) => b.reservation_code === item.reservation_code)
      )
        continue;
      if (
        original &&
        item.closing_kind === "no_show" &&
        expected.some(
          (b) =>
            b.id === original.central_reservation_id &&
            b.status === "confirmed" &&
            b.reservation_code === item.reservation_code &&
            b.checkin_date === item.checkin_date,
        )
      )
        continue;
      fail(code(item.reservation_code) + " · confirmar reserva de origem da taxa no Guia");
    }
    for (const b of expected) {
      const r = indexed.get(b.id);
      const label = code(b.reservation_code);
      if (!r) {
        missing++;
        fail(label + " · importar reserva");
        continue;
      }
      if (!own(r)) {
        fail(label + " · conferir troca de imóvel");
        continue;
      }
      if (
        r.checkin_date !== b.checkin_date ||
        r.checkout_date !== b.checkout_date ||
        (b.channel && channelOf(b.channel) !== r.channel)
      ) {
        fail(label + " · datas ou canal divergentes");
        continue;
      }
      if (b.reservation_code && r.reservation_code !== b.reservation_code) {
        fail(label + " · código da reserva divergente");
        continue;
      }
      matched++;
      if (b.status === "pending") fail(label + " · reserva ainda não confirmada");
      if (replacement(r)) continue;
      if (isStatementExcluded(r)) {
        fail(label + " · reserva ativa fora do cálculo");
        continue;
      }
      const raw = financial.get(b.id);
      const parsed = source.safeParse(raw);
      const f = parsed.data;
      const contract = readFinanceContract(raw);
      if (
        !f ||
        f.reservation_id !== b.id ||
        f.property.id !== b.property_id ||
        f.stay.checkin_date !== b.checkin_date ||
        f.stay.checkout_date !== b.checkout_date ||
        f.reservation_status !== b.status ||
        f.financial_status === "cancelled" ||
        (f.channel && channelOf(f.channel) !== r.channel) ||
        !contract
      ) {
        fail(label + " · conferir recebível no App");
        continue;
      }
      if (contract.inconsistencies.length) {
        const key = (["gross", "cleaning", "platform_fee"] as const).find(
          (k) => contract.markers.includes(k) || contract.markers.includes("classify:" + k),
        );
        fail(
          label +
            " · " +
            (key ? fields[key] + " a conferir no App" : "recebível inconsistente no App"),
        );
        continue;
      }
      let amountsValid = true;
      for (const key of ["gross", "cleaning", "platform_fee"] as const) {
        if (r.manual_amounts.includes(key)) continue;
        const observedKey = key === "cleaning" ? "cleaning_and_linen" : key;
        const obs = z
          .object({
            [observedKey]: z.object({
              origin: z.literal("real"),
              cents: z.number().int().nonnegative().safe(),
            }),
          })
          .safeParse(f.channel_observation);
        const amount = contract.values[key] ?? obs.data?.[observedKey]?.cents;
        if (amount == null || contract.markers.includes("classify:" + key)) {
          amountsValid = false;
          fail(label + " · " + fields[key] + " a confirmar");
        } else if (r[amountKeys[key]] !== amount) {
          amountsValid = false;
          fail(label + " · " + fields[key] + " divergente");
        }
      }
      const projected = rows.find((x) => x.id === r.id);
      const limit = reservationSplit(r, fee).owner;
      if (!projected || projected.updated_at !== r.updated_at) {
        fail(label + " · atualizar leitura");
        continue;
      }
      if (f.payout_mode === "direct_from_channel") {
        if (
          contract.payoutStatus !== "confirmed" ||
          r.payout_flow !== "platform_auto" ||
          contract.ownerReceivedDirect === null ||
          contract.ownerReceivedDirect !== r.owner_direct_cents ||
          contract.ownerReceivedDirect !== limit ||
          (projected.closing_receipt_revision ?? 0) > 0
        )
          fail(label + " · conferir recebimento pela plataforma");
      } else if (
        contract.payoutStatus !== "not_applicable" ||
        r.payout_flow !== "stayo" ||
        r.owner_direct_cents !== 0 ||
        !["stayo_transfer", "unknown"].includes(f.payout_mode)
      ) {
        fail(label + " · conferir quem recebeu");
      } else if (f.payout_mode === "unknown" || (projected.closing_receipt_revision ?? 0) > 0) {
        if (
          r.manual_amounts.includes("owner_direct") ||
          (r.channel === "airbnb" && conditions?.payout_mode === "platform_auto")
        ) {
          fail(label + " · conferir repasse automático");
          continue;
        }
        const revision = projected.closing_receipt_revision ?? 0;
        const canEdit =
          amountsValid &&
          b.status !== "pending" &&
          !transfers.length &&
          p.status === "ativo" &&
          p.owner_id &&
          fee !== null &&
          limit !== null &&
          !r.missing_amounts?.some((key) => key !== IDENTITY_PENDING);
        if (canEdit && limit !== null)
          receipts.push({
            id: r.id,
            updated_at: r.updated_at,
            revision,
            limit,
            allowCredit: f.payout_mode === "unknown",
          });
        if (revision > 0 || projected.closing_receipt_stale) {
          if (
            projected.closing_received_cents == null ||
            closingReceivedCents(projected, fee) === null ||
            (f.payout_mode !== "unknown" && projected.closing_received_cents > 0)
          ) {
            fail(label + " · reconferir recebimento direto");
            unknownIds.push(r.id);
          }
          continue;
        }
        if (projected.closing_received_cents != null) {
          fail(label + " · confirmação sem histórico");
          continue;
        }
        const confirmed = input.confirmations.some(
          (c) =>
            own(c) &&
            c.competence === month &&
            c.owner_id === p.owner_id &&
            c.core_property_id === p.core_property_id &&
            c.reservation_id === r.id &&
            c.reservation_updated_at === r.updated_at,
        );
        if (!confirmed) {
          flowPending = true;
          unknownIds.push(r.id);
          if (!canEdit) continue;
          toConfirm.push({
            id: r.id,
            updated_at: r.updated_at,
            code: label,
            arrival: r.checkin_date,
            departure: r.checkout_date,
          });
        }
      }
    }
    for (const r of local) {
      if (r.central_reservation_id && !expected.some((b) => b.id === r.central_reservation_id)) {
        const cancelled = bookings.some(
          (b) => b.id === r.central_reservation_id && b.status === "cancelled" && !b.is_block,
        );
        if (!(cancelled && replacement(r)))
          fail(code(r.reservation_code) + " · conferir cancelamento ou mudança");
      }
      if (!replacement(r) && !rows.some((x) => x.id === r.id && x.updated_at === r.updated_at))
        fail("Atualize a leitura do fechamento");
    }
    for (const r of rows) {
      if (!isClosingItem(r) && !local.some((x) => x.id === r.id))
        fail("Reserva fora da leitura do ADM");
      if (r.missing_amounts?.includes(IDENTITY_PENDING))
        issues.add(code(r.reservation_code) + " · conferir titular");
      if (
        r.missing_amounts?.some((k) => k !== IDENTITY_PENDING) &&
        ![...issues].some(
          (issue) =>
            issue.startsWith(code(r.reservation_code) + " · ") &&
            !issue.endsWith("conferir titular"),
        )
      )
        fail(code(r.reservation_code) + " · revisar dados da reserva");
    }
    const movement = !!(
      expected.length ||
      rows.length ||
      local.length ||
      s.expenseTotal ||
      transfers.length
    );
    if (s.missingFeeCount) fail("Informar taxa de administração");
    if (!s.isFinalBalance && !sourceMismatch) {
      const withoutIdentity = rows.map((r) => ({
        ...r,
        missing_amounts: r.missing_amounts?.filter((k) => k !== IDENTITY_PENDING) ?? [],
      }));
      if (!computeStatement(month, fee, withoutIdentity, expenses, transfers).isFinalBalance)
        fail("Revisar lançamentos e períodos");
    }
    if (movement && !p.owner_id) issues.add("Vincular proprietário");
    if (movement && p.status !== "ativo") issues.add("Conferir ativação da ficha");
    if (flowPending) issues.add("Confirmar quem recebeu • " + unknownIds.length);
    const reportReady = movement && !issues.size && s.isFinalBalance;
    if (movement && s.balance > 0 && !input.accountIds.includes(p.id)) issues.add("Cadastrar Pix");
    const state = !movement
      ? "empty"
      : transfers.length
        ? "paid"
        : missing
          ? "import"
          : issues.size
            ? "review"
            : "ready";
    return {
      implementationId: p.id,
      cancellations,
      receipts,
      unknownIds,
      snapshot: payoutSnapshot(month, p.owner_id, fee, rows, expenses, transfers),
      state,
      expected: expected.length,
      matched,
      missing,
      issues: [...issues],
      balance: !movement || sourceMismatch ? null : s.balance,
      sourceMismatch,
      flowPending,
      reportReady,
      toConfirm:
        !transfers.length && p.owner_id && p.status === "ativo" && !sourceMismatch ? toConfirm : [],
      dueDay10:
        movement &&
        (s.balance > 0 || !!s.incompleteCount || conditions?.payout_mode === "day10_report"),
      manual: rows.filter((r) => r.manual_amounts.length > 0 || isClosingItem(r)).length,
    };
  });
}

export function auditMatches(row: PropertyAudit | undefined, balance: number) {
  return (
    !!row &&
    (!row.documentStatus || row.documentStatus.closed) &&
    !row.sourceMismatch &&
    !row.flowPending &&
    row.balance === balance
  );
}
