import { localISODate } from "@/lib/local-date";
import { propertyLabel } from "@/lib/property-label";
import { MonthPicker } from "@/components/ui/month-picker";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Plus,
  Trash2,
  RefreshCw,
  RotateCcw,
  CalendarDays,
  CreditCard,
  Coins,
  Wallet,
  BedDouble,
  Globe,
  FileDown,
  Users,
  ArrowUpRight,
  Search,
  X,
  Building2,
  ArrowRight,
  CircleCheck,
  CircleDashed,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { ownerActionAccess } from "@/config/owner-actions";
import { useAuthSession } from "@/lib/auth/session";
import type { OwnerReview } from "@/lib/stayo-central/owner-import";
import { syncCentralReservations, importCentralOwners } from "@/lib/stayo-central/sync.functions";
import { AdminPageHeader } from "@/components/admin/AdminPrimitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput, MoneyCentsInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import {
  isClosingItem,
  computeStatement,
  payoutFee,
  competenceOf,
  isStatementExcluded,
  previousCompetence,
  type PayoutFlow,
} from "@/lib/payout-statement";
import {
  payoutPdfReadiness,
  payoutPdfSplit,
  payoutPdfBalance,
  type PayoutPdfReservation,
} from "@/lib/pdf/payout-pdf";
import { listImplementationCoverUrls } from "@/lib/api/implementation-covers";
import { PayoutPropertyPhoto } from "@/components/admin/PayoutPropertyPicker";
import { PayoutPropertySelection } from "@/components/financeiro/PayoutPropertySelection";
import { readPayoutCatalog } from "@/lib/stayo-central/payout-catalog.functions";
import { matchesPayoutPropertySearch } from "@/lib/payout-properties";
import { payoutChannelGroups } from "@/lib/payout-channel-groups";
import { PayoutItemEditor } from "@/components/financeiro/PayoutItemEditor";
import { PayoutAmountEditor } from "@/components/admin/PayoutAmountEditor";
import { PayoutPaymentPanel } from "@/components/admin/PayoutPaymentPanel";
import { listPayoutReceipts } from "@/lib/api/core-client";

import { PayoutSyncProgress } from "@/components/financeiro/PayoutSyncProgress";
import { PayoutPeriodPicker } from "@/components/financeiro/PayoutPeriodPicker";
import { PayoutAnnualView } from "@/components/financeiro/PayoutAnnualView";
import { PayoutClosingReminder } from "@/components/financeiro/PayoutClosingReminder";
import { ConsolidatedReportDialog } from "@/components/financeiro/ConsolidatedReportDialog";
import {
  payoutPendingLabel,
  payoutRateLabel,
  payoutDisplayRate,
  payoutPresentation,
  payoutHasUnresolvedFlow,
} from "@/lib/payout-presentation";
import { runSyncPeriods, type PeriodResult } from "@/lib/stayo-central/sync-periods";
import { hasCurrentFinanceContract } from "@/lib/finance-contract-version";
import { hasPendingIdentity } from "@/lib/payout-identity";

export const Route = createFileRoute("/financeiro/repasses")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { q?: string; imovel?: string | undefined; mes?: string | undefined } => ({
    q: typeof search["q"] === "string" ? search["q"] : "",
    imovel:
      typeof search["imovel"] === "string" && /^[0-9a-f-]{36}$/i.test(search["imovel"])
        ? search["imovel"]
        : undefined,
    mes:
      typeof search["mes"] === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(search["mes"])
        ? search["mes"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Relatório de repasse — STAYO Admin" },
      {
        name: "description",
        content: "Reservas, despesas e balancete mensal de repasse por imóvel.",
      },
      { property: "og:title", content: "Relatório de repasse — STAYO Admin" },
      {
        property: "og:description",
        content: "Reservas Airbnb com repasse automático, reservas STAYO e balancete do mês.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Page,
});

const CHANNELS = {
  airbnb: "Airbnb",
  booking: "Booking",
  decolar: "Decolar",
  direta: "Reserva direta",
  outro: "Outro",
} as const;
const CATEGORIES = {
  manutencao: "Manutenção",
  lavanderia: "Lavanderia",
  compras: "Compras / enxoval",
  limpeza: "Limpeza",
  taxas: "Taxas",
  implantacao: "Taxa de implantação",
  outro: "Outro",
} as const;
const brl = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const toCents = (v: string) => parseMoneyText(v) ?? 0;
const br = (d: string) => d.split("-").reverse().join("/");
const db = () => {
  const c = getSupabaseBrowserClient();
  if (!c) throw new Error("Indisponível");
  return c;
};
const monthRange = (m: string) => {
  const [y = 2026, mo = 1] = m.split("-").map(Number);
  const end = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  return [`${m}-01`, end] as const;
};

function Page() {
  const qc = useQueryClient();
  const { profile } = useAuthSession();
  const { canOpenProperty, canImportOwners } = ownerActionAccess(profile);
  const { q: searchText, imovel: historyProperty, mes: historyMonth } = Route.useSearch();
  const q = searchText ?? "";
  const navigate = Route.useNavigate();
  const setSearch = (q: string) => navigate({ search: { q }, replace: true });
  const [chosenImpl, setImpl] = useState(historyProperty ?? "");
  const [month, setMonth] = useState(historyMonth ?? previousCompetence());
  const [period, setPeriod] = useState<"mes" | "ano">("mes");
  const [year, setYear] = useState(() => Number(previousCompetence().slice(0, 4)));
  const yearOptions = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() + 1 - i);
  const readCatalog = useServerFn(readPayoutCatalog);
  const catalog = useQuery({
    queryKey: ["payout", "props"],
    queryFn: async () => readCatalog(),
    staleTime: 60000,
    retry: 1,
  });
  // An error invalidates even a cached selection. Never offer a stale beneficiary.
  const props = {
    data: catalog.isError ? undefined : catalog.data?.ready,
    isPending: catalog.isPending,
    isError: catalog.isError,
  };
  const impl = props.data?.some((p) => p.id === chosenImpl) ? chosenImpl : "";
  const propertyIds = props.data?.map((p) => p.id) ?? [];
  const covers = useQuery({
    queryKey: ["payout", "covers", propertyIds],
    enabled: propertyIds.length > 0,
    queryFn: () => listImplementationCoverUrls(propertyIds),
    staleTime: 30 * 60 * 1000,
  });
  const [from, to] = monthRange(month);
  const data = useQuery({
    enabled: !!impl,
    queryKey: ["payout", impl, month],
    queryFn: async () => {
      const c = db();
      const [res, exp, tr, cond] = await Promise.all([
        c
          .from("payout_statement_rows")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .gte("checkin_date", from)
          .lte("checkin_date", to)
          .order("checkin_date"),
        c
          .from("property_expenses")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .gte("occurred_on", from)
          .lte("occurred_on", to)
          .order("occurred_on"),
        c
          .from("payout_transfers")
          .select("*", { count: "exact" })
          .eq("implementation_id", impl)
          .eq("competence", month)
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
        res: res.data ?? [],
        exp: exp.data ?? [],
        tr: tr.data ?? [],
        fee: payoutFee(cond.data?.administration_fee),
        payoutMode: cond.data?.payout_mode,
      };
    },
  });
  const refresh = async () => {
    await Promise.all(
      [
        ["payout"],
        ["payout-annual", impl],
        ["payout-consolidated"],
        ["payout-adjustments", impl],
      ].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  };
  const s = useMemo(
    () =>
      data.data
        ? computeStatement(
            month,
            data.data.fee,
            data.data.res as never,
            data.data.exp,
            data.data.tr,
          )
        : null,
    [data.data, month],
  );
  const remove = async (
    table: "payout_reservations" | "property_expenses" | "payout_transfers",
    id: string,
  ) => {
    if (!confirm("Excluir este lançamento?")) return;
    const { error } = await db().from(table).delete().eq("id", id);
    if (error) toast.error("Não foi possível excluir.");
    else refresh();
  };
  const syncFn = useServerFn(syncCentralReservations);
  const ownersFn = useServerFn(importCentralOwners);
  const receiptsFn = useServerFn(listPayoutReceipts);
  const [syncing, setSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<PeriodResult[]>([]);
  const [syncTarget, setSyncTarget] = useState("");
  const [syncMonths, setSyncMonths] = useState<string[]>([]);
  const target = `${impl}:${period}:${period === "ano" ? year : month}`;
  const visibleResults = syncTarget === target ? syncResults : [];
  const [freshRun, setFreshRun] = useState(false);
  const runSync = async (retry = false, fresh = retry ? freshRun : false) => {
    if (!impl) return;
    if (
      !retry &&
      fresh &&
      !confirm(
        "Reimportar os valores deste período do STAYO APP? Meses com repasse pago e ajustes manuais são mantidos. Somente reservas canceladas ou bloqueadas no APP e sem histórico protegido podem ser removidas.",
      )
    )
      return;
    if (!retry) setFreshRun(fresh);
    const months = retry
      ? visibleResults.filter((r) => r.status === "failed").map((r) => r.month)
      : period === "ano"
        ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`)
        : [month];
    if (!months.length) return;
    setSyncing(true);
    setSyncTarget(target);
    if (!retry) {
      setSyncResults([]);
      setSyncMonths(months);
    }
    try {
      await runSyncPeriods(
        months,
        async (selectedMonth) => {
          const result = await syncFn({
            data: { implementationId: impl, month: selectedMonth, fresh },
          });
          if (!result.ok) throw new Error("Ficha não vinculada ao STAYO APP.");
          for (const key of [
            ["payout", impl, selectedMonth],
            ["payout", "closing"],
            ["payout-consolidated"],
            ["payout-annual", impl],
            ["op-movements"],
            ["op-tasks"],
            ["op-cleaning"],
          ])
            void qc.invalidateQueries({ queryKey: key });
          return result;
        },
        (result) =>
          setSyncResults((previous) =>
            [...previous.filter((r) => r.month !== result.month), result].sort((a, b) =>
              a.month.localeCompare(b.month),
            ),
          ),
        (result) => ({
          failed: result.failed > 0,
          detail: `${result.found} reserva(s) · ${result.imported} nova(s), ${result.updated} atualizada(s)${result.preserved ? ` · ${result.preserved} preservada(s) por falha` : ""}${result.protected ? ` · ${result.protected} protegida(s) por pagamento ou histórico da rotina` : ""}${result.kept ? ` · ${result.kept} ajuste(s) manual(is) preservado(s)` : ""}${result.removed ? ` · ${result.removed} cancelada(s)/bloqueada(s) retirada(s)` : ""}`,
          issues: result.issues.map((i) => `${i.code}: ${i.reason}`),
        }),
      );
    } finally {
      setSyncing(false);
    }
  };
  const [ownerReviews, setOwnerReviews] = useState<OwnerReview[]>([]);
  const runOwners = async () => {
    if (!canImportOwners || syncing) return;
    setSyncing(true);
    try {
      const r = await ownersFn();
      setOwnerReviews(r.review);
      const summary = [
        `${r.linkedProperties} ${r.linkedProperties === 1 ? "imóvel consultado" : "imóveis consultados"}`,
        `${r.created} ${r.created === 1 ? "cadastro criado" : "cadastros criados"}`,
        `${r.linked} ${r.linked === 1 ? "novo vínculo" : "novos vínculos"}`,
      ].join(" · ");
      if (r.review.length) toast.warning(`${summary} · ${r.review.length} para revisão`);
      else toast.success(summary);
      if (r.linked || r.created) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["owners"] }),
          qc.invalidateQueries({ queryKey: ["implementations"] }),
          qc.invalidateQueries({ queryKey: ["payout", "props"] }),
        ]);
      }
    } catch {
      toast.error(
        "Não foi possível concluir a importação. Confira os vínculos antes de tentar novamente.",
      );
    } finally {
      setSyncing(false);
    }
  };
  const auto = data.data?.res.filter((r) => r.payout_flow === "platform_auto") ?? [];

  const closing = data.data
    ? payoutPdfBalance({
        competence: month,
        adminFeePercent: data.data.fee,
        reservations: data.data.res as PayoutPdfReservation[],
        expenses: data.data.exp,
        transfers: data.data.tr,
      })
    : null;

  const amounts = payoutPresentation(
    (data.data?.res ?? []) as PayoutPdfReservation[],
    data.data?.fee ?? null,
  );
  const rate = payoutDisplayRate(
    (data.data?.res ?? []) as PayoutPdfReservation[],
    data.data?.fee ?? null,
  );
  const flowPending =
    payoutHasUnresolvedFlow((data.data?.res ?? []) as PayoutPdfReservation[]) ||
    !!s?.missingFeeCount ||
    !!s?.unavailableCount;
  const displayAmount = (value: number | null) => (value === null ? "Não informado" : brl(value));

  const syncFailed = visibleResults.some((result) => result.status === "failed");
  const selectedProperty = props.data?.find((p) => p.id === impl);
  const propertyTitle = selectedProperty ? propertyLabel(selectedProperty) : "";
  const monthTitle = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const [generating, setGenerating] = useState(false);
  const [consolidatedOpen, setConsolidatedOpen] = useState(false);
  const [reportIds, setReportIds] = useState<string[]>([]);
  const pdfReady =
    !!data.data &&
    payoutPdfReadiness({
      competence: month,
      adminFeePercent: data.data.fee,
      reservations: data.data.res as PayoutPdfReservation[],
    });
  const runPdf = async () => {
    if (!selectedProperty || !data.data || syncFailed) return;
    setGenerating(true);
    try {
      const snapshot = data.data;
      const owner = selectedProperty.owner_id
        ? await db()
            .from("owner_records")
            .select("name")
            .eq("id", selectedProperty.owner_id)
            .maybeSingle()
        : null;
      if (owner?.error) throw owner.error;
      const covers = await listImplementationCoverUrls([selectedProperty.id]).catch(
        () => ({}) as Record<string, string>,
      );
      const { downloadPayoutPdf } = await import("@/lib/pdf/payout-download");
      const receipts = await receiptsFn({ data: { implementationId: impl, competence: month } });
      await downloadPayoutPdf(
        {
          property: propertyTitle,
          propertyCode: selectedProperty.code,
          ownerName: owner?.data?.name,
          competence: month,
          adminFeePercent: snapshot.fee,
          reservations: snapshot.res as PayoutPdfReservation[],
          expenses: snapshot.exp,
          transfers: snapshot.tr,
        },
        covers[selectedProperty.id],
        receipts,
      );
      toast.success("PDF gerado com sua assinatura padrão.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="payout-workspace">
      <AdminPageHeader
        title="Relatório de repasse"
        description={
          propertyTitle
            ? `${propertyTitle} · ${period === "ano" ? `Ano de ${year}` : monthTitle}`
            : "Reservas, despesas e repasses por imóvel"
        }
        actions={
          <Link to="/financeiro" className="admin-inline-link">
            Financeiro
          </Link>
        }
      />
      <div className={`payout-filters${!impl ? " is-browsing" : ""}`}>
        <PayoutPropertySelection
          properties={props.data ?? []}
          covers={covers.data ?? {}}
          value={impl}
          disabled={props.isPending || props.isError || syncing}
          onSelect={(ids) => {
            if (ids.length === 1 && ids[0]) setImpl(ids[0]);
            else {
              setReportIds(ids);
              setConsolidatedOpen(true);
            }
          }}
        />
        {impl ? (
          <PayoutPeriodPicker
            disabled={syncing}
            period={period}
            month={month}
            year={period === "ano" ? year : Number(month.slice(0, 4))}
            years={yearOptions}
            onMonth={(m) => {
              setMonth(m);
              setPeriod("mes");
            }}
            onYearTotal={(y) => {
              setYear(y);
              setPeriod("ano");
            }}
          />
        ) : (
          <label className="payout-month-field grid gap-2 text-xs font-semibold text-muted-foreground">
            Mês de referência
            <MonthPicker
              aria-label="Mês de referência"
              className="h-11 text-foreground"
              value={month}
              onValueChange={setMonth}
              required
            />
          </label>
        )}
        {impl && (
          <div className="payout-filter-actions">
            {canImportOwners && (
              <Button
                variant="outline"
                size="icon"
                className="h-11 w-11"
                disabled={syncing}
                onClick={runOwners}
                title="Importar proprietários vinculados"
                aria-label="Importar proprietários vinculados"
              >
                <Users />
              </Button>
            )}
            <Button
              className="payout-primary h-11"
              disabled={!impl || syncing}
              onClick={() => void runSync()}
            >
              <RefreshCw className={syncing ? "animate-spin" : ""} />
              {syncing ? "Atualizando reservas…" : "Atualizar reservas"}
            </Button>
            <Button
              variant="outline"
              className="h-11"
              disabled={!impl || syncing}
              onClick={() => void runSync(false, true)}
              title="Reimporta os valores do STAYO APP e preserva os ajustes manuais"
            >
              <RotateCcw />
              Limpar e reimportar
            </Button>
            {period === "mes" && (
              <Button
                variant="outline"
                className="h-11"
                disabled={
                  !impl ||
                  syncFailed ||
                  !data.data ||
                  data.isError ||
                  data.isFetching ||
                  generating ||
                  syncing
                }
                onClick={runPdf}
                title={
                  !pdfReady || !s?.isFinalBalance
                    ? "Há pendências: o PDF sai como parcial, com a lista de registros"
                    : "Baixar relatório mensal definitivo"
                }
              >
                <FileDown />
                {generating
                  ? "Gerando PDF…"
                  : !pdfReady || !s?.isFinalBalance
                    ? "Gerar PDF parcial"
                    : "Gerar PDF"}
              </Button>
            )}
          </div>
        )}
      </div>

      {!impl && !catalog.isError && catalog.data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {catalog.data.ready.length} de {catalog.data.activeCount} imóveis ativos no App com
            vínculo conferido
          </p>
          <Button
            variant="outline"
            disabled={syncing || !propertyIds.length}
            onClick={() => {
              setReportIds(propertyIds);
              setConsolidatedOpen(true);
            }}
          >
            <RefreshCw />
            Importar reservas de todos os imóveis
          </Button>
        </div>
      )}
      {!impl && !catalog.isError && !!catalog.data?.review.length && (
        <details className="rounded-lg border bg-muted p-3 text-sm" open>
          <summary className="cursor-pointer font-medium">
            Vínculos que exigem revisão ({catalog.data.review.length})
          </summary>
          <ul>
            {catalog.data.review.map((item, i) => (
              <li key={i} className="mt-2">
                <b>{item.label}</b> · {item.reason}{" "}
                {canOpenProperty && item.id && (
                  <Link
                    className="admin-inline-link"
                    to="/implantacao/$id"
                    params={{ id: item.id }}
                    search={{ secao: "imovel" }}
                  >
                    Conferir ficha
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {selectedProperty && (selectedProperty.status !== "ativo" || !selectedProperty.owner_id) && (
        <p role="status" className="rounded-lg border bg-muted p-3 text-sm">
          Conferência disponível. Para pagar, confira o vínculo com o proprietário e a ativação da
          ficha.
        </p>
      )}
      {canImportOwners && ownerReviews.length > 0 && (
        <details className="rounded-lg border bg-white p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            Vínculos de proprietários para revisar ({ownerReviews.length})
          </summary>
          <ul className="mt-2 divide-y">
            {ownerReviews.map((entry) => (
              <li key={entry.id} className="flex flex-wrap gap-2 py-2">
                <Link
                  to="/implantacao/$id"
                  params={{ id: entry.id }}
                  search={{ secao: "proprietario" }}
                  className="admin-inline-link"
                >
                  {entry.code}
                </Link>
                <span>{entry.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {visibleResults.length > 0 && (
        <PayoutSyncProgress
          results={visibleResults}
          months={syncMonths}
          syncing={syncing}
          onRetry={() => void runSync(true)}
        />
      )}

      {selectedProperty && (
        <div className="payout-selected-property">
          <PayoutPropertyPhoto url={covers.data?.[impl]} name={propertyTitle} large />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-muted-foreground">{selectedProperty.code}</p>
            <h2 className="mt-1 text-xl font-semibold">{propertyTitle}</h2>
            <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarDays size={14} />
              {period === "ano" ? `Ano de ${year}` : monthTitle} · competência pela data de check-in
            </p>
          </div>
          {canOpenProperty && (
            <Link
              to="/implantacao/$id"
              params={{ id: impl }}
              className="admin-inline-link shrink-0"
              aria-label={`Abrir ficha de ${propertyTitle}`}
            >
              Ficha do imóvel <ArrowUpRight size={15} />
            </Link>
          )}
        </div>
      )}

      {consolidatedOpen && (
        <ConsolidatedReportDialog
          open={consolidatedOpen}
          onOpenChange={setConsolidatedOpen}
          properties={props.data ?? []}
          initialMonth={month}
          initialIds={reportIds}
        />
      )}
      {!impl && (
        <PayoutClosingReminder properties={props.data ?? []} month={month} onOpen={setImpl} />
      )}
      {!impl ? (
        <section className="payout-property-browser">
          <div className="payout-catalog-heading">
            <div>
              <span className="payout-catalog-eyebrow">FECHAMENTO MENSAL</span>
              <h2>Imóveis em operação</h2>
            </div>
            <span className="payout-catalog-count">
              {props.data?.filter((p) => matchesPayoutPropertySearch(p, q)).length ?? 0} imóveis
            </span>
          </div>
          <div className="payout-catalog-search">
            <Search aria-hidden="true" />
            <Input
              aria-label="Pesquisar imóveis"
              placeholder="Buscar imóvel, unidade ou código"
              value={q}
              onChange={(e) => setSearch(e.target.value)}
            />
            {q && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Limpar pesquisa"
                onClick={() => setSearch("")}
              >
                <X />
              </Button>
            )}
          </div>
          {props.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Não foi possível conferir os imóveis com o STAYO APP.{" "}
              <Button variant="outline" onClick={() => void catalog.refetch()}>
                Tentar novamente
              </Button>
            </p>
          ) : props.isPending ? (
            <div className="payout-property-grid">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-72 animate-pulse rounded-md bg-muted" />
              ))}
            </div>
          ) : !props.data?.some((p) => matchesPayoutPropertySearch(p, q)) ? (
            <div className="payout-catalog-empty">
              <Building2 />
              <h3>{q ? "Nenhum imóvel encontrado" : "Nenhum imóvel em operação"}</h3>
              {q && (
                <Button variant="outline" onClick={() => setSearch("")}>
                  Limpar pesquisa
                </Button>
              )}
            </div>
          ) : (
            <div className="payout-property-grid">
              {props.data
                ?.filter((p) => matchesPayoutPropertySearch(p, q))
                .map((p) => (
                  <Button
                    key={p.id}
                    variant="outline"
                    className="payout-property-tile"
                    onClick={() => setImpl(p.id)}
                    aria-label={`Abrir relatório de ${propertyLabel(p)}`}
                  >
                    <span className="payout-tile-cover">
                      <PayoutPropertyPhoto
                        url={covers.data?.[p.id]}
                        name={propertyLabel(p)}
                        large
                      />
                      <span className="payout-tile-status">
                        <span />
                        Em operação
                      </span>
                    </span>
                    <span className="payout-tile-body">
                      <span className="payout-tile-code">{p.code}</span>
                      <span className="payout-tile-name">{propertyLabel(p)}</span>
                      <span className="payout-tile-footer">
                        <span>{monthTitle}</span>
                        <span className="payout-tile-arrow">
                          <ArrowRight size={18} />
                        </span>
                      </span>
                    </span>
                  </Button>
                ))}
            </div>
          )}
        </section>
      ) : period === "ano" && selectedProperty ? (
        <PayoutAnnualView
          impl={impl}
          year={year}
          property={propertyTitle}
          propertyCode={selectedProperty.code}
          ownerId={selectedProperty.owner_id}
        />
      ) : data.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível carregar. Verifique se você tem acesso ao financeiro.
        </p>
      ) : !data.data || !s ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <>
          {!data.data.payoutMode &&
            data.data.res.some((r) => !isStatementExcluded(r) && r.channel === "airbnb") && (
              <p role="alert" className="border-l-2 border-destructive bg-muted p-3 text-sm">
                <b>Modalidade de repasse não configurada.</b> As reservas Airbnb mantêm o fluxo
                anterior; atualizar valores não confirma quem recebeu nem altera a modalidade
                automaticamente. Confira a divisão direta no STAYO APP antes do fechamento.
              </p>
            )}
          {syncFailed && (
            <p role="alert">
              Importação incompleta. Confira as pendências e repita a consulta antes de emitir o
              relatório.
            </p>
          )}
          <div className="payout-metrics grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric
              tone="navy"
              icon={<CalendarDays />}
              label="Reservas do mês"
              value={String(s.autoCount + s.stayoCount)}
            />
            <Metric
              tone="received"
              icon={<CreditCard />}
              label="Parte STAYO · calculada"
              value={displayAmount(amounts.stayo)}
            />
            <Metric
              tone="neutral"
              icon={<Coins />}
              label="Proprietário · pagamento direto confirmado"
              value={displayAmount(amounts.ownerDirectConfirmed)}
            />
            <Metric
              tone={s.status === "a_compensar" ? "danger" : "balance"}
              icon={<Wallet />}
              label={
                !s.isFinalBalance
                  ? "Saldo residual preliminar"
                  : s.status === "a_compensar"
                    ? "Saldo residual a compensar"
                    : s.status === "zerado"
                      ? "Saldo residual zerado"
                      : "Saldo residual a repassar"
              }
              value={displayAmount(flowPending ? null : Math.abs(s.balance))}
            />
          </div>
          {data.data.tr.length > 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              Mês com repasse registrado. Os lançamentos estão protegidos.
            </p>
          )}
          <Section
            title="Reservas do mês"
            count={s.autoCount + s.stayoCount}
            subtitle={
              s.itemCount
                ? s.itemCount + " lançamento(s) financeiro(s) em separado."
                : "Ajuste valores, inclua extras ou acrescente uma observação antes de emitir o PDF."
            }
          >
            <ResTable
              projectId={impl}
              month={month}
              rows={(data.data.res as Res[]).filter((r) => !isStatementExcluded(r))}
              feePercent={data.data.fee}
              locked={data.data.tr.length > 0 || syncing}
              onDelete={(id) => remove("payout_reservations", id)}
              onSaved={refresh}
            />
            {!data.data.tr.length && (
              <div className="payout-reservation-actions">
                <PayoutItemEditor
                  projectId={impl}
                  month={month}
                  fee={data.data.fee}
                  onSaved={refresh}
                />
                <ReservationForm impl={impl} flow="stayo" month={month} onSaved={refresh} />
                <ReservationForm impl={impl} flow="platform_auto" month={month} onSaved={refresh} />
              </div>
            )}
          </Section>
          <Section title="Despesas do mês">
            {data.data.exp.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma despesa neste mês.</p>
            ) : (
              <ul className="divide-y text-sm">
                {data.data.exp.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2">
                    <span className="w-20">{br(e.occurred_on)}</span>
                    <span className="flex-1">
                      {CATEGORIES[e.category as keyof typeof CATEGORIES]} · {e.description}
                      {!e.charged_to_owner && " (por conta da STAYO)"}
                    </span>
                    <b>{brl(e.amount_cents)}</b>
                    {!data.data?.tr.length && (
                      <Del onClick={() => remove("property_expenses", e.id)} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!data.data.tr.length && <ExpenseForm impl={impl} month={month} onSaved={refresh} />}
          </Section>
          <Section
            title="Balancete"
            subtitle={`Competência por check-in · administração ${rate === null ? "por reserva" : `de ${rate}%`} sobre a base líquida.`}
          >
            <dl className="grid gap-1 text-sm">
              {(
                [
                  ["Valor líquido de hospedagem das reservas", amounts.net],
                  [`Parte STAYO (${payoutRateLabel(rate)}) · calculada`, amounts.stayo],
                  [
                    `Parte do proprietário (${payoutRateLabel(rate, true)}) · calculada`,
                    amounts.owner,
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2">
                  <dt>{label}</dt>
                  <dd className="shrink-0 tabular-nums">{displayAmount(value)}</dd>
                </div>
              ))}
              <Line l="(−) Despesas do proprietário" v={-s.expenseTotal} />
              <div className="flex justify-between gap-4 border-t py-2">
                <dt className="flex items-center gap-2">
                  <CircleCheck size={16} className="text-primary shrink-0" />
                  Pagamento direto confirmado · Airbnb
                </dt>
                <dd className="shrink-0 tabular-nums">
                  {closing?.airbnbReceived == null ? "Não informado" : brl(closing.airbnbReceived)}
                </dd>
              </div>
              {closing?.hasOtherDirect && (
                <div className="flex justify-between gap-4 py-2">
                  <dt>Pagamento direto confirmado · outras plataformas</dt>
                  <dd className="shrink-0 tabular-nums">
                    {closing.otherDirectReceived == null
                      ? "Não informado"
                      : brl(closing.otherDirectReceived)}
                  </dd>
                </div>
              )}
              <Line l="Repasses STAYO já realizados" v={s.transferred} />
              <div className="flex justify-between gap-4 border-t py-2 font-semibold">
                <dt>Total pago ao proprietário (confirmado)</dt>
                <dd className="shrink-0 tabular-nums">
                  {closing?.totalReceived == null ? "Não informado" : brl(closing.totalReceived)}
                </dd>
              </div>
            </dl>
            {!s.complete && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
              >
                <b>Valores pendentes:</b> {s.incompleteCount + s.autoIncompleteCount} reserva(s) têm
                valor não informado. O último valor conhecido é preservado; o PDF sai parcial e o
                Pix fica bloqueado.
              </p>
            )}
            {s.pendingRecords.length > 0 && (
              <div role="status" className="mt-3 rounded-md border p-3 text-sm">
                <b>Registros que impedem o fechamento ({s.pendingRecords.length}):</b>
                <ul className="mt-2 list-disc pl-5">
                  {s.pendingRecords.map((p) => (
                    <li key={p.code + p.guest}>{payoutPendingLabel(p)}</li>
                  ))}
                </ul>
              </div>
            )}
            {s.autoCount > 0 && !s.missingFeeCount && (
              <dl className="mt-3 grid gap-1 rounded-md border p-3 text-sm">
                <Line
                  l="Recebido direto pela plataforma · valor calculado"
                  v={s.autoOwnerCalculated}
                />
                <div className="flex justify-between gap-4 py-2">
                  <dt>Pagamento confirmado</dt>
                  <dd>{displayAmount(closing?.autoConfirmed ?? null)}</dd>
                </div>
                <Line
                  l="Pendente de comprovação (não é dívida da STAYO)"
                  v={s.autoOwnerUnproven}
                  strong
                />
              </dl>
            )}
            {s.complete && !s.isFinalBalance && (
              <p role="status" className="rounded-md border bg-muted p-3 text-sm">
                <b>Subtotal preliminar, não é fechamento definitivo:</b>{" "}
                {[
                  s.unavailableCount > 0 &&
                    `Reservas fora do cálculo por pendência (${s.unavailableCount})`,
                  s.missingFeeCount > 0 && "taxa de administração a confirmar",
                  s.legacyCount > 0 &&
                    `${s.legacyCount} reserva(s) da integração anterior aguardam conciliação v1.2`,
                  s.directPayoutPendingCount > 0 &&
                    `${s.directPayoutPendingCount} pagamento(s) direto(s) sem comprovação (não é dívida da STAYO nem quitação)`,
                  s.classificationCount > 0 &&
                    `${s.classificationCount} reserva(s) com valor a classificar`,
                  s.inconsistentCount > 0 &&
                    `${s.inconsistentCount} reserva(s) com dados inconsistentes no STAYO APP`,
                ]
                  .filter(Boolean)
                  .join("; ")}
                .
              </p>
            )}
            <div
              className={`mt-3 rounded-md p-4 ${s.status === "a_compensar" ? "bg-destructive/10" : "payout-balance-total"}`}
            >
              <p className="text-sm">
                {!s.isFinalBalance
                  ? "Saldo residual preliminar"
                  : s.status === "a_repassar"
                    ? "Saldo residual a repassar ao proprietário (até o dia 10)"
                    : s.status === "a_compensar"
                      ? "Saldo residual a compensar pelo proprietário"
                      : "Saldo residual zerado"}
              </p>
              <p className="text-2xl font-semibold">
                {displayAmount(flowPending ? null : Math.abs(s.balance))}
              </p>
              {!s.isFinalBalance && (
                <p className="mt-1 text-xs">Confira as pendências indicadas antes do repasse.</p>
              )}
            </div>
            {data.data.tr.length > 0 && (
              <ul className="mt-3 divide-y text-sm">
                {data.data.tr.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 py-2">
                    <span className="flex-1">
                      Repasse em {br(t.paid_on)} · {t.method.toUpperCase()}
                    </span>
                    <b>{brl(t.amount_cents)}</b>
                  </li>
                ))}
              </ul>
            )}
            <PayoutPaymentPanel
              implementationId={impl}
              competence={month}
              balance={s.balance}
              key={[impl, month, s.balance, s.transferred].join("-")}
              complete={
                s.isFinalBalance &&
                pdfReady &&
                selectedProperty?.status === "ativo" &&
                !!selectedProperty.owner_id &&
                !syncing &&
                !syncFailed &&
                !data.isFetching
              }
              pendingCount={s.pendingRecords.length}
              generating={generating}
              onDownload={runPdf}
              onSaved={refresh}
              ownerId={selectedProperty?.owner_id ?? null}
              propertyName={propertyTitle}
            />
          </Section>
        </>
      )}
    </div>
  );
}

function Metric({
  tone,
  icon,
  label,
  value,
}: {
  tone: string;
  icon: ReactNode;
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
function Section({
  title,
  subtitle,
  count,
  children,
}: {
  title: string;
  subtitle?: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="payout-section space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {count !== undefined && (
          <span className="text-sm text-muted-foreground">
            {count} {count === 1 ? "reserva" : "reservas"}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}
const Line = ({ l, v, strong }: { l: string; v: number; strong?: boolean }) => (
  <div className={`flex justify-between gap-4 py-2 ${strong ? "border-t font-semibold" : ""}`}>
    <dt>{l}</dt>
    <dd className="shrink-0 tabular-nums">{brl(v)}</dd>
  </div>
);
const Del = ({ onClick }: { onClick: () => void }) => (
  <Button
    variant="ghost"
    size="icon"
    type="button"
    aria-label="Excluir"
    title="Excluir lançamento"
    onClick={onClick}
    className="text-muted-foreground hover:text-destructive"
  >
    <Trash2 size={16} />
  </Button>
);
const maskCpf = (c?: string | null) => (c ? `***.${c.replace(/\D/g, "").slice(3, 6)}.***-**` : "—");

type Res = PayoutPdfReservation & { id: string; manual_amounts?: string[] | null };
/** Valor que o Guia não informou: nunca exibido como R$ 0,00. */
const Amount = ({ r, k, v }: { r: Res; k: string; v: number | null }) =>
  v === null || r.missing_amounts?.includes(k) ? (
    <span
      className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive"
      title="Valor ou taxa a confirmar"
    >
      Não informado
    </span>
  ) : (
    <>{brl(v)}</>
  );
function ResTable({
  projectId,
  month,
  rows,
  feePercent,
  locked,
  onDelete,
  onSaved,
}: {
  projectId: string;
  month: string;
  rows: Res[];
  locked: boolean;
  feePercent: number | null;
  onDelete: (id: string) => void;
  onSaved: () => void;
}) {
  const groups = payoutChannelGroups(rows, feePercent);
  const rate = payoutDisplayRate(rows, feePercent);
  return (
    <div
      className="payout-grouped-scroll"
      tabIndex={0}
      role="region"
      aria-label="Reservas agrupadas por canal"
    >
      <table className="payout-table payout-grouped-table w-full text-sm">
        <caption className="sr-only">
          Reservas do mês agrupadas por canal, com subtotais de Valor total, STAYO e Proprietário.
        </caption>
        <thead className="text-left text-muted-foreground">
          <tr>
            <th scope="col">Reserva</th>
            <th scope="col">Hóspede titular / CPF</th>
            <th scope="col">Período</th>
            <th scope="col" className="text-right whitespace-nowrap">
              Líquido hospedagem
            </th>
            <th scope="col" className="text-right whitespace-nowrap">
              STAYO · {payoutRateLabel(rate)}
            </th>
            <th scope="col" className="text-right whitespace-nowrap">
              Proprietário · {payoutRateLabel(rate, true)}
            </th>
            <th scope="col">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.channel} data-channel={group.channel}>
            <tr className="payout-group-heading">
              <th colSpan={7} scope="rowgroup">
                <span className="payout-group-heading-content">
                  <span className="inline-flex items-center gap-2">
                    {group.channel === "airbnb" ? (
                      <AirbnbMark />
                    ) : group.channel === "direta" ? (
                      <BedDouble size={18} />
                    ) : (
                      <Globe size={18} />
                    )}
                    {group.channel === "direta"
                      ? "Reservas diretas"
                      : (CHANNELS[group.channel as keyof typeof CHANNELS] ?? "Outro")}
                  </span>
                  <span className="payout-group-count">
                    {group.reservations.length}{" "}
                    {group.reservations.length === 1 ? "lançamento" : "lançamentos"}
                  </span>
                </span>
              </th>
            </tr>
            {group.reservations.length === 0 && (
              <tr>
                <td colSpan={7} className="text-muted-foreground">
                  Nenhuma reserva neste canal no mês.
                </td>
              </tr>
            )}
            {group.reservations.map((r) => {
              const split = payoutPdfSplit(r, feePercent);
              const splitKey =
                r.missing_amounts?.find((k) => ["gross", "cleaning", "platform_fee"].includes(k)) ??
                "gross";
              const confirmed =
                !r.missing_amounts?.includes("owner_direct") && r.owner_direct_cents > 0;
              const direct = r.payout_flow === "platform_auto";
              const legacy = !!r.central_reservation_id && !hasCurrentFinanceContract(r);
              return (
                <tr key={r.id}>
                  <td>
                    <span className="font-semibold">{r.reservation_code || "Sem código"}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {direct ? "Pagamento pela plataforma" : "Repasse pela STAYO"}
                    </span>
                    {legacy && (
                      <span className="mt-1 block text-xs font-medium text-destructive">
                        Integração anterior · conciliação pendente
                      </span>
                    )}
                  </td>
                  <td>
                    <span className="font-medium">{r.guest_name}</span>
                    {r.closing_note && (
                      <span className="block max-w-64 whitespace-normal break-words text-xs">
                        {r.closing_note}
                      </span>
                    )}
                    <span
                      className="mt-1 block text-xs text-muted-foreground"
                      title={
                        hasPendingIdentity(r)
                          ? "Nome e documento aguardam conferência conjunta"
                          : "CPF completo no PDF do relatório"
                      }
                    >
                      {isClosingItem(r)
                        ? "Lançamento financeiro"
                        : hasPendingIdentity(r)
                          ? "Identidade pendente"
                          : !r.guest_cpf && r.guest_document
                            ? "Documento estrangeiro"
                            : `CPF ${maskCpf(r.guest_cpf)}`}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    {isClosingItem(r)
                      ? br(r.checkin_date)
                      : br(r.checkin_date) + " – " + br(r.checkout_date)}
                  </td>
                  <td className="text-right font-semibold whitespace-nowrap">
                    <Amount r={r} k={splitKey} v={split.base} />
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <Amount r={r} k={splitKey} v={split.stayo} />
                  </td>
                  <td className="text-right font-semibold whitespace-nowrap">
                    <span className="inline-flex items-center justify-end gap-1.5">
                      <Amount r={r} k={splitKey} v={split.owner} />
                      {direct && (
                        <span
                          title={
                            confirmed
                              ? "Pagamento direto ao proprietário confirmado"
                              : "Recebimento direto não confirmado"
                          }
                        >
                          {confirmed ? (
                            <CircleCheck
                              size={16}
                              className="payout-receipt-confirmed"
                              aria-label="Pagamento direto confirmado"
                            />
                          ) : (
                            <CircleDashed
                              size={16}
                              className="text-muted-foreground"
                              aria-label="Recebimento direto não confirmado"
                            />
                          )}
                        </span>
                      )}
                    </span>
                  </td>
                  <td>
                    <span className="payout-reservation-actions inline-flex">
                      {!locked && (
                        <PayoutItemEditor
                          key={
                            r.id + ":" + (r as Res & { closing_revision?: number }).closing_revision
                          }
                          projectId={projectId}
                          month={month}
                          fee={feePercent}
                          row={r}
                          onSaved={onSaved}
                        />
                      )}
                      {!locked && !isClosingItem(r) && (
                        <PayoutAmountEditor row={r} onSaved={onSaved} feePercent={split.pct} />
                      )}
                      {!locked && !r.closing_kind && !r.central_reservation_id && (
                        <Del onClick={() => onDelete(r.id)} />
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
            <tr className="payout-group-subtotal">
              <th scope="row" colSpan={3}>
                Subtotal ·{" "}
                {group.channel === "direta"
                  ? "Diretas"
                  : (CHANNELS[group.channel as keyof typeof CHANNELS] ?? "Outro")}
              </th>
              {(["base", "stayo", "owner"] as const).map((key) => (
                <td key={key} className="text-right whitespace-nowrap">
                  {group.complete ? brl(group.totals[key]) : "Não informado"}
                </td>
              ))}
              <td />
            </tr>
          </tbody>
        ))}
      </table>
    </div>
  );
}

function AirbnbMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path d="M12 20c-3-3.4-5.1-6.1-4-8.7 1.4-3 6.6-3 8 0 1.1 2.6-1 5.3-4 8.7Zm0 0c-2.6 2.7-5.5 4.2-8 2.1-2.5-2.2-.7-5.4.4-7.8L9 4.2C9.8 2.5 10.5 1 12 1s2.2 1.5 3 3.2l4.6 10.1c1.1 2.4 2.9 5.6.4 7.8-2.5 2.1-5.4.6-8-2.1Z" />
    </svg>
  );
}

function useSaver(onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (fn: () => PromiseLike<{ error: unknown }>, reset: () => void) => {
      setBusy(true);
      const { error } = await fn();
      setBusy(false);
      if (error) toast.error("Não foi possível salvar.");
      else {
        toast.success("Salvo");
        reset();
        onSaved();
      }
    },
  };
}
const F = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="grid gap-1 text-xs">
    {label}
    {children}
  </label>
);

function ReservationForm({
  impl,
  flow,
  month,
  onSaved,
}: {
  impl: string;
  flow: PayoutFlow;
  month: string;
  onSaved: () => void;
}) {
  const blank = {
    channel: flow === "platform_auto" ? "airbnb" : "booking",
    code: "",
    guest: "",
    cpf: "",
    ci: `${month}-01`,
    co: `${month}-02`,
    gross: "",
    cleaning: "",
    fee: "",
    direct: "",
  };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const { busy, run } = useSaver(onSaved);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus size={16} />
        {flow === "platform_auto" ? "Adicionar repasse pela plataforma" : "Adicionar reserva STAYO"}
      </Button>
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.guest.trim().split(/\s+/).length < 2) {
      toast.error("Informe o nome completo do hóspede titular.");
      return;
    }
    if (competenceOf(f.ci) !== month)
      toast.message("O check-in é de outro mês; a reserva aparecerá naquele mês.");
    run(
      () =>
        db()
          .from("payout_reservations")
          .insert({
            implementation_id: impl,
            payout_flow: flow,
            channel: f.channel,
            reservation_code: f.code || null,
            guest_name: f.guest.trim(),
            guest_cpf: f.cpf.replace(/\D/g, "") || null,
            checkin_date: f.ci,
            checkout_date: f.co,
            gross_cents: toCents(f.gross),
            cleaning_cents: toCents(f.cleaning),
            platform_fee_cents: toCents(f.fee),
            owner_direct_cents: toCents(f.direct),
          }),
      () => {
        setF(blank);
        setOpen(false);
      },
    );
  };
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-3">
      <F label="Origem">
        <select
          className="h-10 rounded-md border bg-background px-2"
          value={f.channel}
          onChange={set("channel")}
        >
          {Object.entries(CHANNELS)
            .filter(([k]) => (flow === "platform_auto" ? k === "airbnb" || k === "outro" : true))
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </select>
      </F>
      <F label="Código da reserva">
        <Input value={f.code} onChange={set("code")} />
      </F>
      <F label="Hóspede titular (nome completo)">
        <Input required value={f.guest} onChange={set("guest")} />
      </F>
      <F label="CPF do titular">
        <Input inputMode="numeric" value={f.cpf} onChange={set("cpf")} />
      </F>
      <F label="Check-in">
        <Input type="date" required value={f.ci} onChange={set("ci")} />
      </F>
      <F label="Check-out">
        <Input type="date" required value={f.co} min={f.ci} onChange={set("co")} />
      </F>
      <F label="Valor total da reserva (R$)">
        <MoneyInput required value={f.gross} onValueChange={(t) => setF({ ...f, gross: t })} />
      </F>
      {flow === "platform_auto" ? (
        <F label="Pago direto ao proprietário (R$)">
          <MoneyInput value={f.direct} onValueChange={(t) => setF({ ...f, direct: t })} />
        </F>
      ) : (
        <>
          <F label="Taxa do canal (R$)">
            <MoneyInput value={f.fee} onValueChange={(t) => setF({ ...f, fee: t })} />
          </F>
        </>
      )}
      <div className="flex items-end gap-2 sm:col-span-3">
        <Button disabled={busy}>Salvar reserva</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function ExpenseForm({
  impl,
  month,
  onSaved,
}: {
  impl: string;
  month: string;
  onSaved: () => void;
}) {
  const today = localISODate();
  const blank = {
    date: competenceOf(today) === month ? today : `${month}-01`,
    cat: "manutencao",
    desc: "",
    value: "",
    owner: true,
  };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(blank);
  const { busy, run } = useSaver(onSaved);
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus size={16} />
        Lançar despesa
      </Button>
    );
  return (
    <form
      className="grid gap-3 rounded-lg border p-3 sm:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        const v = toCents(f.value);
        if (v <= 0) {
          toast.error("Informe o valor.");
          return;
        }
        run(
          () =>
            db().from("property_expenses").insert({
              implementation_id: impl,
              occurred_on: f.date,
              category: f.cat,
              description: f.desc.trim(),
              amount_cents: v,
              charged_to_owner: f.owner,
            }),
          () => {
            setF(blank);
            setOpen(false);
          },
        );
      }}
    >
      <F label="Data">
        <Input
          type="date"
          required
          value={f.date}
          onChange={(e) => setF({ ...f, date: e.target.value })}
        />
      </F>
      <F label="Tipo">
        <select
          className="h-10 rounded-md border bg-background px-2"
          value={f.cat}
          onChange={(e) => setF({ ...f, cat: e.target.value })}
        >
          {Object.entries(CATEGORIES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </F>
      <F label="Descrição">
        <Input required value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} />
      </F>
      <F label="Valor (R$)">
        <MoneyInput required value={f.value} onValueChange={(t) => setF({ ...f, value: t })} />
      </F>
      <label className="flex items-center gap-2 text-sm sm:col-span-4">
        <input
          type="checkbox"
          checked={f.owner}
          onChange={(e) => setF({ ...f, owner: e.target.checked })}
        />
        Descontar do proprietário
      </label>
      <div className="flex gap-2 sm:col-span-4">
        <Button disabled={busy}>Salvar despesa</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
