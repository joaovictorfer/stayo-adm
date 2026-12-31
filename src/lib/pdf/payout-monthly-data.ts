import { hasPendingIdentity } from "../payout-identity";
import { payoutDisplayRate, payoutHasUnresolvedFlow } from "../payout-presentation";
import { reviewMonth, reviewSplit } from "../payout-review";
import {
  closingReceivedCents,
  competenceOf,
  type computeStatement,
  isClosingItem,
  isStatementExcluded,
} from "../payout-statement";
import type { PayoutPdfInput, PayoutPdfReservation } from "./payout-pdf";
const channels = new Map([
  ["airbnb", "Airbnb"],
  ["booking", "Booking"],
  ["booking.com", "Booking"],
  ["decolar", "Decolar"],
  ["direta", "Direta"],
  ["direto", "Direta"],
]);
const kinds = {
  extension: "Prorrogação",
  extra: "Extra",
  cancellation: "Cancelamento",
  no_show: "Não comparecimento",
};

// Nunca imprimir textos operacionais (notes, missing_amounts, guest_name, descrição
// de despesa). Os campos editáveis destinados ao PDF ainda podem conter custos internos.
function mentionsInternalCost(value: string) {
  const text = value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return /limpez|limpar|faxin|enxova|lavander|higieniz|diarista|cleaning|housekeeping|camareira|taxadocanal|taxadecanal|taxadaplataforma|valorbruto/.test(
    text,
  );
}
export function ownerText(value?: string | null) {
  if (!value || mentionsInternalCost(value)) return "";
  return value.replace(/\s+/g, " ").trim();
}
export function reportMonth(competence: string) {
  const name = new Date(competence + "-01T12:00Z").toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return name[0]!.toUpperCase() + name.slice(1);
}
// Somente o tipo do documento. Nunca projetar nome, CPF ou passaporte no demonstrativo.
function documentLabel(r: PayoutPdfReservation) {
  if (hasPendingIdentity(r) || isClosingItem(r)) return "—";
  if (r.guest_cpf?.replace(/\D/g, "").length === 11) return "CPF ••••••";
  return r.guest_document?.trim() ? "Ext. ••••••" : "—";
}

function stayNights(r: PayoutPdfReservation) {
  if (r.closing_kind === "extension") return r.closing_nights ?? null;
  if (isClosingItem(r)) return 0;
  // Datas civis em UTC, inclusive na virada de mês e de ano.
  const n = (Date.parse(r.checkout_date) - Date.parse(r.checkin_date)) / 86400000;
  return Number.isInteger(n) && n > 0 ? n : null;
}

function stayLabel(r: PayoutPdfReservation) {
  const day = (s: string) => s?.slice(5, 10).split("-").reverse().join("/") || "—";
  if (r.closing_kind === "extension" && r.closing_nights)
    return r.closing_nights === 1 ? "1 diária extra" : r.closing_nights + " diárias extras";
  return isClosingItem(r)
    ? day(r.checkin_date)
    : day(r.checkin_date) + " a " + day(r.checkout_date);
}

type Month = Pick<
  PayoutPdfInput,
  "reservations" | "expenses" | "transfers" | "competence" | "adminFeePercent" | "expenseReceiptIds"
>;

/** A observação de um extra pode repetir a identidade da reserva de origem. */
export function monthlySection(input: Month, statement: ReturnType<typeof computeStatement>) {
  const normalize = (text: string) =>
    text
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const privateFields = input.reservations
    .flatMap((r) => [r.guest_name, r.guest_cpf, r.guest_document])
    .map((s) => normalize(s ?? ""))
    .filter(Boolean);
  function safeNote(value?: string | null) {
    const note = ownerText(value);
    if (!note || /@|\b(?:cpf|passaporte|telefone|whatsapp)\b|(?:\d[\s().-]*){10}/i.test(note))
      return "";
    const key = normalize(note);
    return privateFields.some((field) => key.includes(field)) ? "" : note;
  }
  const { competence, adminFeePercent: fee } = input;
  const period = input.reservations.filter((r) => competenceOf(r.checkin_date) === competence);
  const included = period.filter((r) => !isStatementExcluded(r));
  const review = reviewMonth(period, fee);
  const rate = payoutDisplayRate(included, fee);
  const receiptsUnknown =
    review.directPending ||
    payoutHasUnresolvedFlow(period) ||
    statement.invalidReceiptCount > 0 ||
    included.some((r) =>
      r.missing_amounts?.some((x) => x === "owner_direct" || x === "payout_pending"),
    );
  const unresolved = review.unavailable || receiptsUnknown;
  const partial = !statement.isFinalBalance || unresolved;
  const rows = included
    .map((r) => {
      const split = reviewSplit(r, fee);
      const source =
        r.closing_source && included.find((candidate) => candidate.id === r.closing_source);
      const rawChannel = (source || r).channel?.trim().toLowerCase();
      const channel = rawChannel ? (channels.get(rawChannel) ?? "Outro") : "—";
      const code = ownerText((source || r).reservation_code);
      const item = r.closing_kind && r.closing_kind !== "note" ? kinds[r.closing_kind] : null;
      const outside =
        r.payout_flow === "platform_auto"
          ? split.directConfirmed
            ? r.owner_direct_cents
            : null
          : closingReceivedCents(r, fee);
      const received =
        payoutHasUnresolvedFlow([r]) ||
        r.missing_amounts?.some((k) => k === "owner_direct" || k === "payout_pending")
          ? null
          : outside;
      return {
        label: item ?? channel,
        channel,
        code,
        stay: stayLabel(r),
        nights: stayNights(r),
        documentLabel: documentLabel(r),
        net: split.base,
        item: !!item,
        date: r.checkin_date,
        note: safeNote(r.closing_note),
        pct: split.pct,
        stayo: split.stayo,
        owner: split.owner,
        received,
        automatic: r.payout_flow === "platform_auto",
        differs:
          r.payout_flow === "platform_auto" &&
          received !== null &&
          split.owner !== null &&
          split.owner !== received,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.item) - Number(b.item));
  return {
    rate,
    rows,
    partial,
    unavailable: statement.unavailableCount,
    scenario: review.scenario,
    net: review.net,
    stayo: review.stayo,
    owner: review.owner,
    platform:
      receiptsUnknown || statement.unavailableCount
        ? null
        : statement.autoOwnerDirect + statement.receivedOutside,
    paid: statement.transferred,
    expenses: statement.expenseTotal,
    balance: unresolved ? null : statement.balance,
    historical: false,
    expenseRows: expenseDetails(input.expenses, competence, input.expenseReceiptIds),
    transferRows: input.transfers
      .filter((t) => t.competence === competence && t.amount_cents > 0)
      .map((t) => ({ date: t.paid_on, amount: t.amount_cents, label: paymentLabel(t.method) }))
      .sort(byDate),
  };
}
export type OwnerSection = ReturnType<typeof monthlySection>;
export const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);

// Os textos de despesa, dados bancários e descrições internas não são rótulos públicos.
export function expenseLabel(category: string) {
  const categories = new Map([
    ["manutencao", "Manutenção"],
    ["compras", "Compras"],
    ["taxas", "Taxas"],
    ["implantacao", "Taxa de implantação"],
  ]);
  return categories.get(category) ?? "Despesa do imóvel";
}
export function paymentLabel(method: string) {
  const methods = new Map([
    ["pix", "Pix"],
    ["ted", "TED"],
    ["transferencia", "Transferência"],
    ["dinheiro", "Dinheiro"],
  ]);
  return methods.get(method?.toLowerCase()) ?? "Repasse Stayo";
}

export type MonthlyExpense = {
  id?: string;
  category: string;
  occurred_on: string;
  amount_cents: number;
  charged_to_owner: boolean;
};
export type ExpenseAttachment = { expenseId: string; name: string; mime: string; url: string };
export function expenseDetails(
  expenses: MonthlyExpense[],
  month: string,
  receiptIds: string[] = [],
) {
  const entries = expenses
    .filter(
      (e) => e.charged_to_owner && e.occurred_on.startsWith(month + "-") && e.amount_cents > 0,
    )
    .map((e) => ({
      date: e.occurred_on,
      amount: e.amount_cents,
      label: expenseLabel(e.category),
      references: receiptIds.flatMap((id, i) => (e.id && e.id === id ? [i + 1] : [])),
    }))
    .sort(byDate);
  if (entries.reduce((sum, e) => sum + e.references.length, 0) !== receiptIds.length)
    throw new Error("Confira o vínculo dos recibos de despesa antes de gerar o PDF.");
  return entries;
}
