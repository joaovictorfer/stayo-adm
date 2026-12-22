import { addDaysISO, localISODate, parseCalendarDate } from "../local-date";
import { hasPendingIdentity } from "../payout-identity";
import {
  computeStatement,
  isPayoutUnavailable,
  isStatementExcluded,
  payoutFee,
  reservationSplit,
  type StatementReservation,
} from "../payout-statement";
import { connectGuide, reservations as readStays } from "./guide.server";
import { projectGuideNights } from "./guide-nights";
import { complete, type Db } from "./assignment-store.server";
import {
  itemsSchema,
  monthSchema,
  statementTotals,
  type StatementItem,
} from "./statement-contract";

/** Somente para revisão interna. A ficha e a vigência vêm da autorização no servidor. */
export async function suggestions(
  db: Db,
  implementationId: string,
  month: string,
  start: string,
  end: string | null,
  propertyId: string,
): Promise<{ items: StatementItem[]; warnings: string[]; suppressGuide?: boolean }> {
  const first = month + "-01";
  if (
    !monthSchema.safeParse(month).success ||
    !parseCalendarDate(start) ||
    (end !== null && (!parseCalendarDate(end) || end < start))
  )
    throw Error("Período inválido.");
  const last = addDaysISO(addDaysISO(first, 31).slice(0, 7) + "-01", -1);
  const from = start > first ? start : first;
  const until = end && end < last ? end : last;
  if (from > until) throw Error("Mês fora da autorização.");
  const today = localISODate();
  const partial = from !== first || until !== last;
  const warnings = new Set<string>();

  const reservations = db
    .from("payout_reservations")
    .select(
      "checkin_date,checkout_date,channel,central_reservation_id,payout_flow,gross_cents,cleaning_cents,platform_fee_cents,owner_direct_cents,manual_amounts,missing_amounts,notes",
      { count: "exact" },
    )
    .eq("implementation_id", implementationId)
    .gte("checkin_date", from)
    .lte("checkin_date", until)
    .order("checkin_date");
  const [conditions, stays, expenses, payments, transferCount] = await Promise.all([
    db
      .from("implementation_contract_conditions")
      .select("administration_fee", { count: "exact" })
      .eq("implementation_id", implementationId),
    end ? reservations.lte("checkout_date", end) : reservations,
    db
      .from("property_expenses")
      .select("occurred_on,amount_cents,charged_to_owner", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("charged_to_owner", true)
      .gte("occurred_on", from)
      .lte("occurred_on", until),
    db
      .from("payout_transfers")
      .select("id,competence,amount_cents,paid_on", { count: "exact" })
      .eq("implementation_id", implementationId)
      .eq("competence", month)
      .gte("paid_on", from)
      .lte("paid_on", end && end < today ? end : today),
    // Omitir uma baixa fora da vigência recriaria um saldo já liquidado.
    // Verifique somente a contagem total, sem carregar dados dessas baixas.
    db
      .from("payout_transfers")
      .select("id", { count: "exact", head: true })
      .eq("implementation_id", implementationId)
      .eq("competence", month),
  ]);
  const contracts = complete(conditions);
  if (contracts.length > 1) throw Error("Confira as condições da ficha.");
  const fee = payoutFee(contracts[0]?.administration_fee);
  const costs = complete(expenses);
  const transfers = complete(payments);
  if (transferCount.error || transferCount.count === null) throw Error("Leitura incompleta");
  if (transfers.length !== transferCount.count)
    warnings.add("Confira os repasses registrados fora do período autorizado.");
  const rows: (StatementReservation & { checkout_date: string })[] = [];
  const cents = (n: number) => Number.isSafeInteger(n) && n >= 0;
  let suppressGuide = transferCount.count > 0 || costs.length > 0;
  for (const row of complete(stays)) {
    if (isStatementExcluded(row) || row.manual_amounts.length || row.owner_direct_cents > 0)
      suppressGuide = true;
    if (isPayoutUnavailable(row))
      warnings.add("Há reservas canceladas, bloqueadas ou sem recebível. Confira a conciliação.");
    if (isStatementExcluded(row)) continue;
    if (hasPendingIdentity(row)) warnings.add("Há identificação pendente em reserva do mês.");
    const flow = row.payout_flow;
    if (
      (flow !== "stayo" && flow !== "platform_auto") ||
      !parseCalendarDate(row.checkin_date) ||
      !parseCalendarDate(row.checkout_date) ||
      row.checkin_date < from ||
      row.checkin_date > until ||
      row.checkout_date <= row.checkin_date ||
      (end && row.checkout_date > end) ||
      ![row.gross_cents, row.cleaning_cents, row.platform_fee_cents, row.owner_direct_cents].every(
        cents,
      )
    ) {
      warnings.add("Confira as datas, os valores e a modalidade das reservas.");
      continue;
    }
    if (flow === "platform_auto") {
      if (
        row.channel !== "airbnb" ||
        row.checkin_date > today ||
        !row.central_reservation_id ||
        !row.owner_direct_cents ||
        row.manual_amounts.includes("owner_direct") ||
        row.missing_amounts.some((k) => k === "payout_pending" || k === "owner_direct")
      )
        warnings.add(
          "Recebimento direto sem confirmação. Não assumir quitação nem dívida da Stayo.",
        );
    } else if (row.owner_direct_cents > 0 || row.missing_amounts.includes("payout_flow_pending"))
      warnings.add("Confira quem recebeu cada reserva antes de calcular o saldo da Stayo.");
    rows.push({ ...row, payout_flow: flow });
  }
  const summary = computeStatement(month, fee, rows, costs, transfers);
  if (summary.missingFeeCount) warnings.add("Confira a taxa de administração das reservas.");
  if (summary.legacyCount) warnings.add("Concilie as reservas da integração anterior.");
  if (!summary.isFinalBalance)
    warnings.add("Há pendências de conciliação no balancete. Confira em Financeiro, Repasses.");

  // A data do Pix pode cair no mês seguinte. Nunca ratear uma baixa mensal por
  // um vínculo parcial, nem tratar uma solicitação ou baixa avulsa como comprovante.
  if (transfers.length) {
    const eligible = transfers.filter(
      (t) =>
        !partial &&
        t.competence === month &&
        !!parseCalendarDate(t.paid_on) &&
        t.paid_on >= from &&
        t.paid_on <= today &&
        (!end || t.paid_on <= end) &&
        cents(t.amount_cents) &&
        t.amount_cents > 0,
    );
    const receipts = eligible.length
      ? complete(
          await db
            .from("payout_payment_requests")
            .select("transfer_id,amount_cents", { count: "exact" })
            .eq("implementation_id", implementationId)
            .eq("competence", month)
            .in(
              "transfer_id",
              eligible.map((t) => t.id),
            )
            .not("receipt_path", "is", null)
            .gt("receipt_size", 0),
        )
      : [];
    if (
      eligible.length !== transfers.length ||
      receipts.length !== transfers.length ||
      eligible.some(
        (t) => !receipts.some((r) => r.transfer_id === t.id && r.amount_cents === t.amount_cents),
      )
    )
      warnings.add("Confira a vigência, a competência e o comprovante de cada repasse registrado.");
  }
  if (
    costs.some(
      (c) =>
        !c.charged_to_owner ||
        !cents(c.amount_cents) ||
        !parseCalendarDate(c.occurred_on) ||
        c.occurred_on < from ||
        c.occurred_on > today ||
        c.occurred_on > until,
    )
  )
    warnings.add("Confira as despesas do proprietário.");
  // Uma sugestão parcial poderia cobrar novamente uma baixa omitida.
  if (warnings.size) return { items: [], warnings: [...warnings], suppressGuide };
  // Uma importação antiga pode ainda ter o valor de uma estadia que saiu
  // do Guia, foi transferida, cancelada ou retida para conferência.
  if (rows.length) {
    try {
      const official = await readStays(connectGuide(), propertyId);
      const nights = projectGuideNights(official, propertyId, first, addDaysISO(last, 1), today, {
        start,
        end,
      });
      if (
        rows.some(
          (row) =>
            !row.central_reservation_id ||
            !official.some(
              (o) =>
                o.id === row.central_reservation_id &&
                o.checkin_date === row.checkin_date &&
                o.checkout_date === row.checkout_date &&
                !o.is_block &&
                o.status !== "cancelled" &&
                !o.review &&
                nights[row.checkin_date]?.checkIn === row.checkin_date &&
                nights[row.checkin_date]?.checkOut === row.checkout_date,
            ),
        )
      ) {
        return {
          items: [],
          suppressGuide: true,
          warnings: [
            "O Guia e o financeiro divergem. Confira o imóvel, as datas e os cancelamentos.",
          ],
        };
      }
    } catch {
      return {
        items: [],
        suppressGuide: true,
        warnings: ["Não foi possível conferir as reservas no Guia. Tente novamente."],
      };
    }
  }
  if (partial)
    warnings.add("Período parcial. Confira a divisão dos valores antes de fechar o mês.");
  const items: StatementItem[] = [];
  function add(kind: StatementItem["kind"], date: string, amount: number, label: string) {
    if (amount > 0) items.push({ id: crypto.randomUUID(), kind, date, amount, label });
  }
  for (const row of rows) {
    const { owner } = reservationSplit(row, fee);
    if (row.payout_flow === "platform_auto") {
      // A data é a referência da estadia. O Guia não informa a data bancária.
      if (owner !== row.owner_direct_cents)
        warnings.add(
          "O valor recebido da Airbnb difere da divisão contratual. Confira a diferença separadamente.",
        );
      add("earning", row.checkin_date, row.owner_direct_cents, "Ganho direto via Airbnb");
      add("airbnb", row.checkin_date, row.owner_direct_cents, "Recebido via Airbnb pela estadia");
    } else if (owner !== null) {
      const forecast = row.checkout_date > today;
      add(forecast ? "forecast" : "earning", row.checkin_date, owner, "Hospedagem líquida");
    }
  }
  for (const c of costs) add("deduction", c.occurred_on, c.amount_cents, "Despesa do imóvel");
  for (const t of transfers) add("transfer", t.paid_on, t.amount_cents, "Repasse da Stayo");
  if (!itemsSchema.safeParse(items).success)
    return {
      items: [],
      suppressGuide: true,
      warnings: ["Confira a quantidade e os valores dos itens antes de preparar o mês."],
    };
  // O balancete considera também as reservas futuras. A revisão mostra a
  // previsão em separado, mas a soma precisa fechar com o mesmo motor.
  const totals = statementTotals(items);
  if (totals.balance + totals.forecast !== summary.balance)
    throw Error("Divergência no balancete.");
  if (!items.length)
    warnings.add("Sem valores elegíveis no Admin. Confira a cobertura das reservas.");
  else if (!rows.length)
    warnings.add("Nenhuma reserva elegível no Admin. Confira a cobertura antes de fechar o mês.");
  return {
    items: items.sort((a, b) => a.date.localeCompare(b.date)),
    warnings: [...warnings],
    suppressGuide,
  };
}
