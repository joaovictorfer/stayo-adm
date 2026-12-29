import { PayoutReceiptEditor, type ReceiptChoice } from "./PayoutReceiptEditor";
import type { PropertyAudit } from "@/lib/payout-audit";
import { ChevronDown, CircleAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PayoutItemEditor } from "./PayoutItemEditor";
import { PayoutAmountEditor } from "@/components/admin/PayoutAmountEditor";
import { hasPendingIdentity } from "@/lib/payout-identity";
import { hasCurrentFinanceContract } from "@/lib/finance-contract-version";
import {
  closingReceivedCents,
  isClosingItem,
  countStays,
  isStatementExcluded,
} from "@/lib/payout-statement";
import { payoutDisplayRate, payoutRateLabel } from "@/lib/payout-presentation";
import { reviewMonth, reviewSplit } from "@/lib/payout-review";
import type { payoutPdfBalance, PayoutPdfReservation } from "@/lib/pdf/payout-pdf";

export type ReservationRow = PayoutPdfReservation & {
  id: string;
  closing_revision?: number | null;
  closing_nights?: number | null;
  manual_amounts?: string[] | null;
};
type Closing = ReturnType<typeof payoutPdfBalance>;
const brl = (value: number | null) =>
  value === null
    ? "A conferir"
    : ((value || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const date = (iso: string, year: boolean) =>
  iso
    .slice(year ? 0 : 5, 10)
    .split("-")
    .reverse()
    .join("/");
const channelNames: Record<string, string> = {
  direta: "Direta",
  airbnb: "Airbnb",
  booking: "Booking",
  decolar: "Decolar",
};
const fields: Record<string, string> = {
  gross: "valor bruto",
  cleaning: "limpeza",
  platform_fee: "taxa do canal",
  owner_direct: "pagamento direto",
};

function Item({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: number | null | string;
  strong?: boolean;
}) {
  return (
    <div className={strong ? "pr-line pr-strong" : "pr-line"}>
      <dt>{label}</dt>
      <dd>{typeof value === "string" ? value : brl(value)}</dd>
    </div>
  );
}

function Reservation({
  row: r,
  choice,
  unknown,
  showPlatform,
  rate,
  percent,
  projectId,
  month,
  locked,
  onDelete,
  onSaved,
}: {
  row: ReservationRow;
  choice: ReceiptChoice | undefined;
  unknown: boolean;
  showPlatform: boolean;
  rate: number | null;
  percent: number | null;
  projectId: string;
  month: string;
  locked: boolean;
  onDelete: (id: string) => void;
  onSaved: () => void;
}) {
  const split = reviewSplit(r, percent);
  const missing = r.missing_amounts ?? [];
  const manual = r.manual_amounts ?? [];
  const adjustment = isClosingItem(r);
  const itemLabel =
    r.closing_kind === "extension"
      ? "Prorrogação"
      : r.closing_kind === "no_show"
        ? "Não comparecimento"
        : r.closing_kind === "cancellation"
          ? "Multa de cancelamento"
          : "Extra";
  const direct = r.payout_flow === "platform_auto";
  const legacy = r.central_reservation_id && !hasCurrentFinanceContract(r);
  const sameYear = r.checkin_date.slice(0, 4) === r.checkout_date.slice(0, 4);
  const source = (key: string) => (manual.includes(key) ? " · confirmado no ADM" : "");
  const value = (key: string, cents: number) => (missing.includes(key) ? null : cents);
  const identity = hasPendingIdentity(r);
  const code = r.reservation_code || "Sem código";
  const outside = closingReceivedCents(r, percent);
  const flowUnknown = unknown || r.closing_receipt_stale || missing.includes("payout_flow_pending");
  const platform = flowUnknown
    ? null
    : direct
      ? split.directConfirmed
        ? r.owner_direct_cents
        : null
      : outside;
  const period = adjustment
    ? r.closing_kind === "extension"
      ? (r.closing_nights ?? 0) + (r.closing_nights === 1 ? " diária extra" : " diárias extras")
      : date(r.checkin_date, false)
    : date(r.checkin_date, !sameYear) + " – " + date(r.checkout_date, !sameYear);
  const receipt =
    flowUnknown || outside === null
      ? "Fluxo a conferir"
      : direct
        ? split.directConfirmed
          ? "Pago pela plataforma"
          : "Pagamento a conferir"
        : outside && outside > 0
          ? outside === split.owner
            ? "Pago pela plataforma"
            : "Repasse parcial"
          : "Via Stayo";
  const tags = [
    ...Object.keys(fields)
      .filter((k) => missing.includes(k))
      .map((k) => fields[k]),
    identity && "titular",
    (flowUnknown || (direct && platform === null) || outside === null) &&
      !missing.includes("owner_direct") &&
      "recebimento",
    legacy && "origem",
    split.pct === null && "administração",
    missing.some((k) => k.startsWith("classify:")) && "classificação",
    missing.includes("inconsistent") && "valores divergentes",
  ].filter(Boolean);
  const document = identity
    ? "Titular a conferir"
    : r.guest_cpf
      ? "CPF ***." + r.guest_cpf.replace(/\D/g, "").slice(3, 6) + ".***-**"
      : r.guest_document
        ? "Documento estrangeiro"
        : "Sem documento";
  return (
    <details className="pr-row">
      <summary>
        <span className="pr-stay">
          <strong>{adjustment ? itemLabel : channelNames[r.channel] || "Outro"}</strong>
          <span>{code}</span>
        </span>
        <span className="pr-dates">{period}</span>
        <span className="pr-share">
          <span className={rate === null ? "" : "pr-mobile"}>
            Stayo {payoutRateLabel(split.pct)}
          </span>
          {brl(split.stayo)}
        </span>
        <span className="pr-share">
          <span className={rate === null ? "" : "pr-mobile"}>
            Proprietário {payoutRateLabel(split.pct, true)}
          </span>
          <strong>{brl(split.owner)}</strong>
          {split.scenario && <span>Se a taxa for zero</span>}
        </span>
        {showPlatform && (
          <span className="pr-share pr-platform">
            <span className="pr-mobile">Via plataforma</span>
            {platform === null ? "Pendente" : brl(platform)}
          </span>
        )}
        <ChevronDown size={17} aria-hidden />
        {tags.length > 0 && (
          <span className="pr-flag">
            <CircleAlert size={14} aria-hidden />
            Conferir {tags.join(" e ")}
          </span>
        )}
      </summary>
      <div className="pr-body">
        <p className="pr-caption">
          {adjustment
            ? "Lançamento do fechamento"
            : r.central_reservation_id
              ? "Importada do Guia"
              : "Cadastro no ADM"}{" "}
          · {receipt}
        </p>
        <dl>
          <Item
            label={
              adjustment
                ? "Valor líquido recebido"
                : (split.netted ? "Valor após taxa" : "Valor da reserva") + source("gross")
            }
            value={value("gross", r.gross_cents)}
          />
          {!adjustment && (
            <>
              <Item
                label={"Taxa do canal" + source("platform_fee")}
                value={
                  split.netted ? "Já descontada" : value("platform_fee", -r.platform_fee_cents)
                }
              />
              <Item
                label={"Limpeza e enxoval" + source("cleaning")}
                value={value("cleaning", -r.cleaning_cents)}
              />
              <Item
                label={split.scenario ? "Líquido se a taxa for zero" : "Hospedagem líquida"}
                value={split.base}
                strong
              />
            </>
          )}
          <Item
            label={
              "Stayo · " + (split.pct === null ? "taxa a conferir" : payoutRateLabel(split.pct))
            }
            value={split.stayo === null ? null : -split.stayo}
          />
          <Item
            label={split.scenario ? "Parcela estimada" : "Parcela do proprietário"}
            value={split.owner}
            strong
          />
          {!direct && r.closing_received_cents != null && platform !== null && (
            <>
              <Item label="Recebido direto pelo proprietário" value={-platform} />
              <Item
                label="Falta a Stayo repassar"
                value={
                  split.owner == null || platform > split.owner ? null : split.owner - platform
                }
                strong
              />
            </>
          )}
          {direct && (
            <Item label={"Recebimento direto" + source("owner_direct")} value={platform} />
          )}
        </dl>
        {direct && (
          <p className="pr-caption">O repasse da Stayo exclui a parcela atribuída à plataforma.</p>
        )}
        {r.closing_note && <p className="pr-caption pr-note">No relatório · {r.closing_note}</p>}
        {!adjustment && (
          <p className="pr-caption">
            {r.guest_name} · {document}
          </p>
        )}
        {identity && (
          <p className="pr-caption">
            Confira no Guia se nome e documento pertencem ao mesmo titular.
          </p>
        )}
        {!locked && choice && (
          <PayoutReceiptEditor
            key={[choice.id, choice.updated_at, choice.revision, choice.limit].join("-")}
            choice={choice}
            implementationId={projectId}
            month={month}
            onSaved={onSaved}
          />
        )}
        {!locked && (
          <div className="pr-edit mt-3 flex flex-wrap items-center gap-2">
            {!adjustment && <PayoutAmountEditor row={r} feePercent={split.pct} onSaved={onSaved} />}
            <PayoutItemEditor
              projectId={projectId}
              month={month}
              row={r}
              fee={percent}
              onSaved={onSaved}
              key={r.id + "-" + r.closing_revision}
            />
            {!r.central_reservation_id && !r.closing_kind && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={"Excluir lançamento " + code}
                title="Excluir lançamento"
                className="ml-auto text-muted-foreground hover:text-destructive"
                onClick={() => onDelete(r.id)}
              >
                <Trash2 size={15} />
              </Button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

export function PayoutMonthReview({
  rows,
  percent,
  closing,
  audit,
  sourcePending = false,
  withhold = false,
  projectId,
  month,
  locked,
  onDelete,
  onSaved,
}: {
  rows: ReservationRow[];
  percent: number | null;
  closing: Closing;
  audit?: PropertyAudit | undefined;
  sourcePending?: boolean;
  withhold?: boolean;
  projectId: string;
  month: string;
  locked: boolean;
  onDelete: (id: string) => void;
  onSaved: () => void;
}) {
  const s = closing.statement;
  const calculated = reviewMonth(rows, percent);
  const review = withhold
    ? { ...calculated, unavailable: true, net: null, stayo: null, owner: null, directPending: true }
    : calculated;
  const rate = payoutDisplayRate(rows, percent);
  const active = rows.filter((r) => !isStatementExcluded(r));
  const simulations = active.filter((r) => reviewSplit(r, percent).scenario).length;
  const showPlatform = active.some(
    (r) =>
      r.payout_flow === "platform_auto" ||
      (r.closing_received_cents ?? 0) > 0 ||
      r.closing_receipt_stale ||
      r.missing_amounts?.includes("payout_flow_pending") ||
      audit?.unknownIds?.includes(r.id),
  );
  const received =
    review.directPending || review.unavailable || audit?.flowPending || !!audit?.unknownIds?.length
      ? null
      : closing.totalReceived;
  const identityRows = active.filter((r) => hasPendingIdentity(r));
  const onlyIdentity =
    !sourcePending &&
    identityRows.length > 0 &&
    !review.unavailable &&
    !review.scenario &&
    !review.directPending &&
    s.pendingRecords.length === identityRows.length &&
    s.pendingRecords.every(
      (p) =>
        p.reasons.length === 1 &&
        identityRows.some((r) => (r.reservation_code || "Sem código") === p.code),
    );
  const stays = countStays(active);
  const pending = sourcePending || !s.isFinalBalance || review.unavailable || review.directPending;
  const title = review.unavailable
    ? "Saldo do mês"
    : sourcePending
      ? "Saldo estimado"
      : s.balance < 0
        ? "A compensar"
        : s.balance === 0
          ? "Saldo do mês"
          : pending
            ? "Repasse estimado"
            : "A repassar";
  return (
    <div className="pr-review">
      <section className="pr-summary" aria-label="Resumo do mês">
        <div className="pr-totals">
          <div>
            <span>Stayo {payoutRateLabel(rate)}</span>
            <strong>{brl(review.stayo)}</strong>
          </div>
          <div>
            <span>Proprietário {payoutRateLabel(rate, true)}</span>
            <strong>{brl(review.owner)}</strong>
          </div>
          <div>
            <span>Já recebido</span>
            <strong>{brl(received)}</strong>
            {s.transferred > 0 && showPlatform && received !== null && (
              <small>Inclui {brl(s.transferred)} da Stayo</small>
            )}
          </div>
          <div>
            <span>{title}</span>
            <strong className="pr-total">
              {review.unavailable ? "Em apuração" : brl(Math.abs(s.balance))}
            </strong>
          </div>
        </div>
        {review.scenario && (
          <p className="pr-caption">
            {simulations === 1
              ? "A estimativa considera taxa zero na reserva direta."
              : "A estimativa considera taxa zero nas reservas diretas em revisão."}
          </p>
        )}
        {review.unavailable && (
          <p className="pr-caption">Faltam dados para calcular o total do mês.</p>
        )}
        <details className="pr-breakdown">
          <summary>
            Como chegamos ao valor
            <ChevronDown size={16} aria-hidden />
          </summary>
          <dl>
            {!review.unavailable && (
              <>
                <Item
                  label="Total antes das deduções"
                  value={active.reduce((sum, r) => sum + r.gross_cents, 0)}
                />
                <Item
                  label={review.scenario ? "Canal · estimativa" : "Taxas dos canais"}
                  value={
                    -active.reduce(
                      (sum, r) => sum + (reviewSplit(r, percent).netted ? 0 : r.platform_fee_cents),
                      0,
                    )
                  }
                />
                <Item
                  label="Limpeza e enxoval"
                  value={-active.reduce((sum, r) => sum + r.cleaning_cents, 0)}
                />
              </>
            )}
            <Item label="Hospedagem líquida" value={review.net} strong />
            <Item
              label={"Administração · " + payoutRateLabel(rate)}
              value={review.stayo === null ? null : -review.stayo}
            />
            <Item label="Parcela do proprietário" value={review.owner} strong />
            {s.autoCount > 0 && (
              <Item
                label="Parcela via plataforma"
                value={review.unavailable ? null : -s.autoOwnerCalculated}
              />
            )}
            {s.receivedOutside > 0 && (
              <Item
                label="Já recebido pela plataforma nas reservas com repasse da Stayo"
                value={-s.receivedOutside}
              />
            )}
            <Item label="Despesas do proprietário" value={-s.expenseTotal} />
            <Item label="Já repassado pela Stayo" value={-s.transferred} />
            <Item label={title} value={review.unavailable ? null : Math.abs(s.balance)} strong />
          </dl>
          {(s.autoCount > 0 || s.receivedOutside > 0) && (
            <dl className="mt-3">
              <Item
                label="Pago pela plataforma"
                value={
                  received === null || closing.autoConfirmed == null
                    ? null
                    : closing.autoConfirmed + s.receivedOutside
                }
              />
              <Item
                label="Direto sem comprovação"
                value={review.unavailable ? null : s.autoOwnerUnproven}
              />
              <Item label="Total pago ao proprietário" value={received} strong />
            </dl>
          )}
          <p className="pr-caption">
            A administração incide sobre o líquido de cada reserva após taxa do canal e limpeza.
          </p>
        </details>
      </section>
      <section
        className="pr-reservations"
        data-platform={showPlatform}
        aria-label="Reservas do mês"
      >
        <div className="pr-head">
          <h2>
            Reservas do mês ({stays})
            {s.itemCount > 0
              ? " · " + s.itemCount + (s.itemCount === 1 ? " ajuste" : " ajustes")
              : ""}
          </h2>
          <span className={pending ? "pr-badge" : "pr-caption"}>
            {pending ? "Em revisão" : "Apurado"}
          </span>
        </div>
        <div className="pr-columns">
          <span>Canal ou extra</span>
          <span>Período</span>
          <span>Stayo {payoutRateLabel(rate)}</span>
          <span>Proprietário {payoutRateLabel(rate, true)}</span>
          {showPlatform && <span>Via plataforma</span>}
        </div>
        {active.map((r) => (
          <Reservation
            key={r.id}
            choice={audit?.receipts?.find(
              (c) =>
                c.id === r.id &&
                c.updated_at === (r as { updated_at?: string }).updated_at &&
                c.revision === (r.closing_receipt_revision ?? 0),
            )}
            unknown={withhold || !!audit?.unknownIds?.includes(r.id)}
            showPlatform={showPlatform}
            rate={rate}
            projectId={projectId}
            month={month}
            row={r}
            percent={percent}
            locked={locked}
            onSaved={onSaved}
            onDelete={onDelete}
          />
        ))}
        {!active.length && <p className="pr-caption">Nenhuma reserva incluída neste mês.</p>}
        {!!audit?.cancellations?.length && (
          <details className="pr-breakdown">
            <summary>
              Cancelamentos do Guia ({audit.cancellations.length})
              <ChevronDown size={16} aria-hidden />
            </summary>
            <p className="pr-caption">
              A hospedagem cancelada fica fora da soma. Confira no extrato se houve multa.
            </p>
            <ul className="divide-y">
              {audit.cancellations.map((item, index) => (
                <li
                  key={item.code + item.arrival + index}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span>
                    <strong>{item.code}</strong> · {date(item.arrival, false)} a{" "}
                    {date(item.departure, !item.departure.startsWith(month.slice(0, 4)))}
                  </span>
                  {item.state === "available" && !locked ? (
                    <PayoutItemEditor
                      projectId={projectId}
                      month={month}
                      cancellation={item}
                      fee={percent}
                      onSaved={onSaved}
                    />
                  ) : (
                    <span className="pr-caption">
                      {item.state === "recorded"
                        ? "Taxa lançada"
                        : item.state === "conflict"
                          ? "Conferir origem"
                          : "Conferir histórico"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!onlyIdentity && s.pendingRecords.length > 0 && (
          <details className="pr-breakdown pr-issues">
            <summary>
              {s.pendingRecords.length === 1
                ? "Ver pendência do mês"
                : s.pendingRecords.length + " pendências do mês"}
              <ChevronDown size={16} aria-hidden />
            </summary>
            <ul>
              {s.pendingRecords.map((record, i) => (
                <li key={i} className="mb-2 text-sm">
                  <strong>{record.code}</strong> · {record.reasons.join(". ")}
                </li>
              ))}
            </ul>
            <p className="pr-caption">PDF parcial. O Pix fica indisponível durante a revisão.</p>
          </details>
        )}
      </section>
    </div>
  );
}
