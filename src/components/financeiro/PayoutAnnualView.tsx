import { useServerFn } from "@tanstack/react-start";
import { payoutSnapshot } from "@/lib/payout-snapshot";
import { readPayoutAudit } from "@/lib/stayo-central/payout-audit.functions";
import { auditMatches } from "@/lib/payout-audit";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileDown, CalendarDays, Wallet, Coins, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import {
  computeAnnualStatement,
  payoutFee,
  competenceOf,
  compactCompetences,
  isStatementExcluded,
} from "@/lib/payout-statement";
import {
  payoutPendingLabel,
  payoutRateLabel,
  payoutDisplayRate,
  payoutPresentation,
  payoutHasUnresolvedFlow,
} from "@/lib/payout-presentation";
import { hasPendingIdentity } from "@/lib/payout-identity";
import type { PayoutPdfReservation } from "@/lib/pdf/payout-pdf";

const brl = (c: number | null) =>
  c === null
    ? "Não informado"
    : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d: string) => d.split("-").reverse().join("/");
const monthName = (c: string) =>
  new Date(`${c}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
const CHANNELS: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking",
  decolar: "Decolar",
  direta: "Reserva direta",
  outro: "Outro",
};

export function PayoutAnnualView({
  impl,
  year,
  property,
  propertyCode,
  ownerId,
}: {
  impl: string;
  year: number;
  property: string;
  propertyCode: string;
  ownerId: string | null;
}) {
  const readAudit = useServerFn(readPayoutAudit);
  const [includeFuture, setIncludeFuture] = useState(false);
  const [generating, setGenerating] = useState(false);
  const data = useQuery({
    queryKey: ["payout-annual", impl, year],
    queryFn: async () => {
      const c = getSupabaseBrowserClient();
      if (!c) throw new Error("Indisponível");
      const [res, exp, tr, cond] = await Promise.all([
        c
          .from("payout_statement_rows")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .gte("checkin_date", `${year}-01-01`)
          .lte("checkin_date", `${year}-12-31`)
          .order("checkin_date"),
        c
          .from("property_expenses")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .gte("occurred_on", `${year}-01-01`)
          .lte("occurred_on", `${year}-12-31`)
          .order("occurred_on"),
        c
          .from("payout_transfers")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .gte("competence", `${year}-01`)
          .lte("competence", `${year}-12`)
          .order("paid_on"),
        c
          .from("implementation_contract_conditions")
          .select("administration_fee,payout_mode")
          .eq("implementation_id", impl)
          .maybeSingle(),
      ]);
      for (const r of [res, exp, tr, cond]) if (r.error) throw r.error;
      if ([res, exp, tr].some((r) => r.count == null || r.data?.length !== r.count))
        throw new Error("Leitura incompleta dos lançamentos de repasse.");
      return {
        res: (res.data ?? []) as unknown as PayoutPdfReservation[],
        exp: exp.data ?? [],
        tr: tr.data ?? [],
        fee: payoutFee(cond.data?.administration_fee),
        payoutMode: cond.data?.payout_mode,
      };
    },
  });
  const a = useMemo(
    () =>
      data.data
        ? computeAnnualStatement(year, data.data.fee, data.data.res, data.data.exp, data.data.tr, {
            includeFuture,
          })
        : null,
    [data.data, year, includeFuture],
  );
  const shown = useMemo(
    () =>
      !a || !data.data
        ? []
        : data.data.res.filter(
            (r) =>
              !isStatementExcluded(r) &&
              a.months.some((m) => m.competence === competenceOf(r.checkin_date)),
          ),
    [a, data.data],
  );

  const runPdf = async () => {
    if (!data.data || !a) return;
    setGenerating(true);
    try {
      for (const m of a.months) {
        const checked = (await readAudit({ data: { month: m.competence } })).find(
          (row) => row.implementationId === impl,
        );
        const version = payoutSnapshot(
          m.competence,
          ownerId,
          data.data.fee,
          data.data.res,
          data.data.exp,
          data.data.tr,
        );
        if (
          !checked?.snapshot ||
          checked.snapshot !== version ||
          (checked.state !== "empty" &&
            (!auditMatches(checked, m.statement.balance) ||
              (!checked.reportReady && checked.state !== "paid")))
        ) {
          throw new Error(
            "Confira o fechamento de " +
              monthName(m.competence) +
              " antes de emitir o informe anual.",
          );
        }
      }
      const c = getSupabaseBrowserClient();
      const owner =
        ownerId && c
          ? await c.from("owner_records").select("name, document").eq("id", ownerId).maybeSingle()
          : null;
      if (owner?.error) throw owner.error;
      const { downloadAnnualPayoutPdf } = await import("@/lib/pdf/payout-download");
      await downloadAnnualPayoutPdf({
        property,
        propertyCode,
        ownerName: owner?.data?.name ?? null,
        ownerDocument: owner?.data?.document ?? null,
        year,
        includeFuture,
        adminFeePercent: data.data.fee,
        reservations: data.data.res,
        expenses: data.data.exp as never,
        transfers: data.data.tr as never,
      });
      toast.success(
        `${a.isFinalBalance ? "Informe anual" : "Informe anual preliminar"} gerado com sua assinatura padrão.`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF.");
    } finally {
      setGenerating(false);
    }
  };

  if (data.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível carregar o ano.
      </p>
    );
  if (!a) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  const T = a.totals;
  const amounts = payoutPresentation(shown, data.data?.fee ?? null);
  const rate = payoutDisplayRate(shown, data.data?.fee ?? null);
  const flowPending =
    payoutHasUnresolvedFlow(shown) ||
    a.months.some((m) => m.statement.missingFeeCount || m.statement.unavailableCount);
  return (
    <div className="grid gap-4">
      {!data.data?.payoutMode && shown.some((r) => r.channel === "airbnb") && (
        <p role="alert" className="border-l-2 border-destructive bg-muted p-3 text-sm">
          <b>Modalidade de repasse não configurada.</b> As reservas Airbnb mantêm o fluxo anterior;
          atualizar valores não confirma quem recebeu nem altera automaticamente a modalidade.
          Confira a divisão direta no STAYO APP antes do fechamento.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={includeFuture}
            onCheckedChange={setIncludeFuture}
            aria-label="Incluir meses futuros"
          />
          Incluir meses futuros (previstos)
        </label>
        <Button
          className="payout-primary h-11"
          disabled={generating || data.isFetching}
          onClick={runPdf}
        >
          <FileDown />
          {generating
            ? "Gerando PDF…"
            : `Gerar informe anual${a.isFinalBalance ? "" : " preliminar"} ${year}`}
        </Button>
      </div>
      {(a.hasForecast || a.incompleteMonths.length > 0 || a.preliminaryMonths.length > 0) && (
        <p role="status" className="rounded-md border bg-muted p-3 text-sm">
          {a.hasForecast && "Inclui meses previstos, com valores sujeitos a alteração. "}
          {a.incompleteMonths.length > 0 &&
            `Meses com valores ainda não informados: ${compactCompetences(a.incompleteMonths)}. `}
          {a.preliminaryMonths.length > 0 &&
            `Confira os registros pendentes de ${compactCompetences(a.preliminaryMonths)} antes de fechar o período.`}
        </p>
      )}
      <div className="payout-metrics grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <M
          tone="navy"
          icon={<CalendarDays />}
          label={`Reservas em ${year}`}
          value={String(T.reservationCount)}
        />
        <M
          tone="received"
          icon={<CreditCard />}
          label="Parte STAYO · calculada"
          value={brl(amounts.stayo)}
        />
        <M
          tone="neutral"
          icon={<Coins />}
          label="Proprietário · pagamento direto confirmado"
          value={brl(amounts.ownerDirectConfirmed)}
        />
        <M
          tone="balance"
          icon={<Wallet />}
          label="Repassado pela STAYO"
          value={brl(T.transferred)}
        />
      </div>
      <section className="rounded-md border bg-card p-4">
        <details className="mb-4 border-b pb-3">
          <summary className="cursor-pointer text-sm font-semibold">
            Registros pendentes (
            {a.months.reduce((count, m) => count + m.statement.pendingRecords.length, 0)})
          </summary>
          <ul className="mt-3 grid gap-2 text-xs">
            {a.months.flatMap((m) =>
              m.statement.pendingRecords.map((p) => (
                <li key={m.competence + p.code}>
                  {monthName(m.competence)} · {payoutPendingLabel(p)}
                </li>
              )),
            )}
          </ul>
        </details>
        <h3 className="mb-3 font-semibold">Resumo do ano</h3>
        <dl className="grid gap-1 text-sm">
          {(
            [
              ["Valor líquido de hospedagem das reservas", amounts.net],
              [`Parte STAYO (${payoutRateLabel(rate)}) · calculada`, amounts.stayo],
              [`Parte do proprietário (${payoutRateLabel(rate, true)}) · calculada`, amounts.owner],
              [
                "Recebido pelo proprietário diretamente na plataforma · confirmado",
                amounts.ownerDirectConfirmed,
              ],
              ["(−) Despesas do proprietário", -T.expenseTotal],
              ["(−) Repasses realizados pela STAYO", -T.transferred],
              [
                `${a.isFinalBalance ? "" : "Preliminar · "}${T.balance < 0 ? "Saldo residual a compensar" : "Saldo residual a repassar"}`,
                flowPending ? null : Math.abs(T.balance),
              ],
            ] as const
          ).map(([l, v]) => (
            <div key={l} className="flex justify-between gap-4 border-b py-2 last:border-0">
              <dt>{l}</dt>
              <dd className="tabular-nums">{brl(v)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="overflow-x-auto rounded-md border bg-card p-4">
        <h3 className="mb-1 font-semibold">Mês a mês</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          Somente os meses incluídos entram nos totais. Competência definida pela data de check-in.
        </p>
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-2">Mês</th>
              <th className="text-right">Reservas</th>
              <th className="text-right">Líquido</th>
              <th className="text-right">STAYO · calculada</th>
              <th className="text-right">Proprietário · calculada</th>
              <th className="text-right">Repassado</th>
            </tr>
          </thead>
          <tbody>
            {a.months.map((m) => {
              const amounts = payoutPresentation(
                shown.filter((r) => competenceOf(r.checkin_date) === m.competence),
                data.data?.fee ?? null,
              );
              return (
                <tr
                  key={m.competence}
                  className={`border-t ${m.forecast ? "text-muted-foreground" : ""}`}
                >
                  <td className="py-2 capitalize">
                    {monthName(m.competence)}
                    {m.forecast && (
                      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs normal-case">
                        Previsto
                      </span>
                    )}
                    {!m.statement.complete ? (
                      <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-xs normal-case text-destructive">
                        Incompleto
                      </span>
                    ) : (
                      !m.statement.isFinalBalance && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs normal-case">
                          Preliminar
                        </span>
                      )
                    )}
                  </td>
                  <td className="text-right tabular-nums">{m.reservationCount}</td>
                  <td className="text-right tabular-nums">{brl(amounts.net)}</td>
                  <td className="text-right tabular-nums">{brl(amounts.stayo)}</td>
                  <td className="text-right tabular-nums">{brl(amounts.owner)}</td>
                  <td className="text-right tabular-nums">{brl(m.statement.transferred)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <section className="rounded-md border bg-card p-4">
        <h3 className="mb-3 font-semibold">
          Reservas do ano <span className="text-muted-foreground">({shown.length})</span>
        </h3>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma reserva no período.</p>
        ) : (
          <ul className="divide-y text-sm">
            {shown.map((r) => (
              <li
                key={r.reservation_code ?? `${r.checkin_date}${r.guest_name}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
              >
                <span className="w-24 capitalize text-muted-foreground">
                  {monthName(competenceOf(r.checkin_date))}
                </span>
                <span className="min-w-0 flex-1">
                  <b>{r.guest_name}</b> · {CHANNELS[r.channel] ?? "Outro"} · {br(r.checkin_date)}–
                  {br(r.checkout_date)}
                  {hasPendingIdentity(r) && (
                    <small className="block text-xs text-muted-foreground">
                      Identidade pendente
                    </small>
                  )}
                </span>
                <span className="text-right">
                  <b className="tabular-nums">
                    {brl(payoutPresentation([r], data.data?.fee ?? null).net)}
                  </b>
                  <small className="block text-xs text-muted-foreground">
                    {r.payout_flow === "platform_auto"
                      ? r.missing_amounts?.some((k) =>
                          ["owner_direct", "payout_pending"].includes(k),
                        )
                        ? "Pagamento direto não confirmado"
                        : `Confirmado ${brl(r.owner_direct_cents)}`
                      : payoutHasUnresolvedFlow([r])
                        ? "Recebedor a conciliar · fluxo anterior"
                        : "Repasse administrado pela STAYO"}
                    {r.missing_amounts?.some((m) => m.startsWith("classify:"))
                      ? " · a classificar"
                      : ""}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
function M({
  tone,
  icon,
  label,
  value,
}: {
  tone: string;
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className={`payout-metric is-${tone}`}>
      <span className="payout-metric-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0">
        <p>{label}</p>
        <strong>{value}</strong>
      </div>
    </div>
  );
}
