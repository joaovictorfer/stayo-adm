import { ChevronDown, CircleAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PayoutAmountEditor } from "@/components/admin/PayoutAmountEditor";
import { hasPendingIdentity } from "@/lib/payout-identity";
import { hasCurrentFinanceContract } from "@/lib/finance-contract-version";
import { isStatementExcluded } from "@/lib/payout-statement";
import { payoutDisplayRate, payoutRateLabel } from "@/lib/payout-presentation";
import { reviewMonth, reviewSplit } from "@/lib/payout-review";
import type { payoutPdfBalance, PayoutPdfReservation } from "@/lib/pdf/payout-pdf";

export type ReservationRow = PayoutPdfReservation & {
  id: string;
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
  percent,
  locked,
  onDelete,
  onSaved,
}: {
  row: ReservationRow;
  percent: number | null;
  locked: boolean;
  onDelete: (id: string) => void;
  onSaved: () => void;
}) {
  const split = reviewSplit(r, percent);
  const missing = r.missing_amounts ?? [];
  const manual = r.manual_amounts ?? [];
  const direct = r.payout_flow === "platform_auto";
  const legacy = r.central_reservation_id && !hasCurrentFinanceContract(r);
  const sameYear = r.checkin_date.slice(0, 4) === r.checkout_date.slice(0, 4);
  const source = (key: string) => (manual.includes(key) ? " · ajuste manual" : "");
  const value = (key: string, cents: number) => (missing.includes(key) ? null : cents);
  const identity = hasPendingIdentity(r);
  const code = r.reservation_code || "Sem código";
  const receipt = missing.includes("payout_flow_pending")
    ? "Fluxo a conferir"
    : direct
      ? split.directConfirmed
        ? "Pago pela plataforma"
        : "Pagamento a conferir"
      : "Via Stayo";
  const tags = [
    ...Object.keys(fields)
      .filter((k) => missing.includes(k))
      .map((k) => fields[k]),
    identity && "titular",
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
          <strong>
            {date(r.checkin_date, !sameYear)} – {date(r.checkout_date, !sameYear)}
          </strong>
          <span>
            {channelNames[r.channel] || "Outro"} · {code}
          </span>
        </span>
        <span className="pr-share">
          <strong>{brl(split.owner)}</strong>
          <span>{split.scenario ? "Se a taxa for zero" : receipt}</span>
        </span>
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
          {r.central_reservation_id ? "Importada do Guia" : "Cadastro no ADM"} · {receipt}
        </p>
        <dl>
          <Item
            label={(split.netted ? "Valor após taxa" : "Valor da reserva") + source("gross")}
            value={value("gross", r.gross_cents)}
          />
          <Item
            label={"Taxa do canal" + source("platform_fee")}
            value={split.netted ? "Já descontada" : value("platform_fee", -r.platform_fee_cents)}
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
          {direct && (
            <Item
              label={"Recebimento direto" + source("owner_direct")}
              value={split.directConfirmed ? r.owner_direct_cents : null}
            />
          )}
        </dl>
        {direct && (
          <p className="pr-caption">O repasse da Stayo exclui a parcela atribuída à plataforma.</p>
        )}
        <p className="pr-caption">
          {r.guest_name} · {document}
        </p>
        {identity && (
          <p className="pr-caption">
            Confira no Guia se nome e documento pertencem ao mesmo titular.
          </p>
        )}
        {!locked && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            {(missing.length > 0 || manual.length > 0) && (
              <PayoutAmountEditor row={r} feePercent={split.pct} onSaved={onSaved} />
            )}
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
  locked,
  onDelete,
  onSaved,
}: {
  rows: ReservationRow[];
  percent: number | null;
  closing: Closing;
  locked: boolean;
  onDelete: (id: string) => void;
  onSaved: () => void;
}) {
  const s = closing.statement;
  const review = reviewMonth(rows, percent);
  const rate = payoutDisplayRate(rows, percent);
  const active = rows.filter((r) => !isStatementExcluded(r));
  const simulations = active.filter((r) => reviewSplit(r, percent).scenario).length;
  const pending = !s.isFinalBalance || review.unavailable || review.directPending;
  const title = review.unavailable
    ? "Saldo do mês"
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
        <div className="pr-head">
          <span>{title}</span>
          <span className={pending ? "pr-badge" : "pr-caption"}>
            {pending ? "Em revisão" : "Apurado"}
          </span>
        </div>
        <strong className="pr-total">
          {review.unavailable ? "Em apuração" : brl(Math.abs(s.balance))}
        </strong>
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
            <Item label="Hospedagem líquida" value={review.net} />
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
            <Item label="Despesas do proprietário" value={-s.expenseTotal} />
            <Item label="Já repassado pela Stayo" value={-s.transferred} />
            <Item label={title} value={review.unavailable ? null : Math.abs(s.balance)} strong />
          </dl>
          {s.autoCount > 0 && (
            <dl className="mt-3">
              <Item
                label="Pago pela plataforma"
                value={review.directPending ? null : closing.autoConfirmed}
              />
              <Item
                label="Direto sem comprovação"
                value={review.unavailable ? null : s.autoOwnerUnproven}
              />
              <Item
                label="Total pago ao proprietário"
                value={review.directPending ? null : closing.totalReceived}
                strong
              />
            </dl>
          )}
          <p className="pr-caption">
            A administração incide sobre o líquido de cada reserva após taxa do canal e limpeza.
          </p>
        </details>
      </section>
      <section className="pr-reservations" aria-label="Reservas do mês">
        <div className="pr-head">
          <h2>Reservas do mês ({active.length})</h2>
          <span className="pr-caption">Proprietário</span>
        </div>
        {active.map((r) => (
          <Reservation
            key={r.id}
            row={r}
            percent={percent}
            locked={locked}
            onSaved={onSaved}
            onDelete={onDelete}
          />
        ))}
        {!active.length && <p className="pr-caption">Nenhuma reserva incluída neste mês.</p>}
        {s.pendingRecords.length > 0 && (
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
