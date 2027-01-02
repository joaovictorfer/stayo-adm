import { PayoutTracking } from "@/components/financeiro/PayoutTracking";
import { payoutSnapshot } from "@/lib/payout-snapshot";
import { localISODate } from "@/lib/local-date";
import { propertyLabel } from "@/lib/property-label";
import { MonthPicker } from "@/components/ui/month-picker";
import {
  ExpenseReceiptPicker,
  ExpenseReceipts,
  type SaveReceipt,
  type ReceiptChoice,
} from "@/components/financeiro/ExpenseReceipts";
import { uploadExpenseReceipt } from "@/lib/payout-expense-receipts.functions";
import { getPdfExtras } from "@/lib/pdf/payout-extras";
import { PayoutIncidentBatch } from "@/components/financeiro/PayoutIncidentBatch";
import { PayoutMonthEditor } from "@/components/financeiro/PayoutMonthEditor";
import { createFileRoute, Link, useBlocker } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Plus,
  Trash2,
  RefreshCw,
  RotateCcw,
  Ellipsis,
  FileDown,
  Users,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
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
  payoutFee,
  competenceOf,
  previousCompetence,
  type PayoutFlow,
} from "@/lib/payout-statement";
import {
  payoutPdfReadiness,
  payoutPdfBalance,
  type PayoutPdfReservation,
} from "@/lib/pdf/payout-pdf";
import { listImplementationCoverUrls } from "@/lib/api/implementation-covers";
import { PayoutAuditDetail } from "@/components/financeiro/PayoutAuditDetail";
import { readPayoutAudit } from "@/lib/stayo-central/payout-audit.functions";
import { auditMatches, type AuditState } from "@/lib/payout-audit";
import { PayoutPropertySelection } from "@/components/financeiro/PayoutPropertySelection";
import { PayoutItemEditor } from "@/components/financeiro/PayoutItemEditor";
import { readPayoutCatalog } from "@/lib/stayo-central/payout-catalog.functions";
import { matchesPayoutPropertySearch } from "@/lib/payout-properties";
import { PayoutMonthReview, type ReservationRow } from "@/components/financeiro/PayoutMonthReview";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { PayoutPaymentPanel } from "@/components/admin/PayoutPaymentPanel";
import { listPayoutReceipts } from "@/lib/api/core-client";

import { PayoutSyncProgress } from "@/components/financeiro/PayoutSyncProgress";
import { PayoutPeriodPicker } from "@/components/financeiro/PayoutPeriodPicker";
import { PayoutAnnualView } from "@/components/financeiro/PayoutAnnualView";
import { PayoutClosingReminder } from "@/components/financeiro/PayoutClosingReminder";
import { ConsolidatedReportDialog } from "@/components/financeiro/ConsolidatedReportDialog";
import { runSyncPeriods, type PeriodResult } from "@/lib/stayo-central/sync-periods";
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
  const chosenImpl = historyProperty ?? "";
  const month = historyMonth ?? previousCompetence();
  const setSearch = (q: string) => navigate({ search: { q, mes: month }, replace: true });
  const setMonth = (mes: string) =>
    navigate({ search: { q, mes, imovel: historyProperty }, replace: true });
  const [filter, setFilter] = useState<AuditState | "all">("all");
  const setImpl = (id: string) => {
    setPeriod("mes");
    void navigate({ search: { q, mes: month, imovel: id || undefined }, replace: true });
  };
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
    refetch: catalog.refetch,
  };
  const impl = props.data?.some((p) => p.id === chosenImpl) ? chosenImpl : "";
  const selectedProperty = props.data?.find((p) => p.id === impl);
  const receiptOwnerId = selectedProperty?.owner_id;
  const propertyIds = props.data?.map((p) => p.id) ?? [];
  const readAudit = useServerFn(readPayoutAudit);
  const audit = useQuery({
    queryKey: ["payout", "closing", month, propertyIds],
    enabled: period === "mes" && propertyIds.length > 0,
    queryFn: () => readAudit({ data: { month } }),
    staleTime: 30000,
    retry: 1,
  });
  const audited = audit.isError ? undefined : audit.data;
  const current = audited?.find((a) => a.implementationId === impl);
  const pending =
    props.data?.filter((p) => {
      const row = audited?.find((a) => a.implementationId === p.id);
      return (
        row &&
        (row.state === "review" || row.state === "import") &&
        !row.documentStatus?.closed &&
        matchesPayoutPropertySearch(p, q) &&
        (filter === "all" || filter === row.state)
      );
    }) ?? [];
  const next =
    pending.find(
      (p) => p.id !== impl && pending.indexOf(p) > pending.findIndex((x) => x.id === impl),
    ) ?? pending.find((p) => p.id !== impl);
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
          .order("checkin_date")
          .order("reservation_code")
          .order("closing_kind", { nullsFirst: true })
          .order("id"),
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
        ["payout", impl, month],
        ["payout-annual", impl],
        ["payout", "closing"],
        ["payout-consolidated"],
        ["payout-adjustments", impl],
      ].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
  };
  const remove = async (table: "payout_reservations" | "property_expenses", id: string) => {
    if (!confirm("Excluir este lançamento?")) return;
    const { error } = await db().from(table).delete().eq("id", id);
    if (error) toast.error("Não foi possível excluir.");
    else refresh();
  };
  const syncFn = useServerFn(syncCentralReservations);
  const ownersFn = useServerFn(importCentralOwners);
  const receiptsFn = useServerFn(listPayoutReceipts);
  const uploadReceipt = useServerFn(uploadExpenseReceipt);
  const canManageReceipts =
    !!profile?.active && ["admin", "super_admin", "finance"].includes(profile.role);
  const [savingReceipt, setSavingReceipt] = useState(false);
  const saveReceipt: SaveReceipt | null =
    canManageReceipts && receiptOwnerId
      ? async (expenseId, choice) => {
          const payload = new FormData();
          payload.set("implementationId", impl);
          payload.set("month", month);
          payload.set("expenseId", expenseId);
          payload.set("expectedOwnerId", receiptOwnerId);
          payload.set("file", choice.file);
          payload.set("share", String(choice.share));
          setSavingReceipt(true);
          try {
            await uploadReceipt({ data: payload });
            await qc.invalidateQueries({ queryKey: ["expense-receipts", impl, month] });
          } finally {
            setSavingReceipt(false);
          }
        }
      : null;
  const [syncing, setSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<PeriodResult[]>([]);
  const [syncTarget, setSyncTarget] = useState("");
  const [syncMonths, setSyncMonths] = useState<string[]>([]);
  const target = `${impl}:${period}:${period === "ano" ? year : month}`;
  const visibleResults = syncTarget === target ? syncResults : [];
  const [freshRun, setFreshRun] = useState(false);
  const [documentMode, setDocumentMode] = useState<{ key: string; edit: boolean } | null>(null);
  const [documentBusy, setDocumentBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useBlocker({
    disabled: !dirty && !documentBusy && !savingReceipt,
    enableBeforeUnload: dirty || documentBusy || savingReceipt,
    shouldBlockFn: () =>
      documentBusy || savingReceipt || !window.confirm("Sair e descartar alterações não salvas?"),
  });
  const editing =
    !!impl &&
    period === "mes" &&
    !!data.data &&
    (!data.data.tr.length || !!current?.documentStatus?.closed) &&
    (documentMode?.key === target
      ? documentMode.edit
      : !!current?.legacyReceipts ||
        data.data.fee === null ||
        !!current?.documentStatus ||
        audit.isError);
  const runSync = async (retry = false, fresh = retry ? freshRun : false) => {
    if (!impl || documentBusy) return;
    if (dirty) {
      toast.warning("Salve o rascunho antes de atualizar.");
      return;
    }
    if (
      !retry &&
      fresh &&
      !confirm(
        "Reimportar os valores deste período do STAYO APP? Meses com repasse pago e ajustes manuais são mantidos. Somente reservas canceladas ou bloqueadas no APP e sem histórico protegido podem ser removidas.",
      )
    )
      return;
    if (
      !fresh &&
      !confirm(
        "Atualizar reservas e valores do App? A importação pode criar tarefas de limpeza para as próximas saídas.",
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
            ["payout-document", impl, selectedMonth],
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
          detail: `${result.found} reserva(s) · ${result.imported} nova(s), ${result.updated} atualizada(s)${result.preserved ? ` · ${result.preserved} preservada(s) para conferência` : ""}${result.protected ? ` · ${result.protected} protegida(s) por pagamento ou histórico da rotina` : ""}${result.kept ? ` · ${result.kept} ajuste(s) manual(is) preservado(s)` : ""}${result.removed ? ` · ${result.removed} cancelada(s)/bloqueada(s) retirada(s)` : ""}`,
          issues: result.issues.map((i) => `${i.code}: ${i.reason}`),
        }),
      );
    } finally {
      await qc.invalidateQueries({ queryKey: ["payout", "closing"] });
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
  const closing = data.data
    ? payoutPdfBalance({
        competence: month,
        adminFeePercent: data.data.fee,
        reservations: data.data.res as PayoutPdfReservation[],
        expenses: data.data.exp,
        transfers: data.data.tr,
      })
    : null;

  const s = closing?.statement;
  const syncFailed = visibleResults.some((result) => result.status === "failed");
  const [generating, setGenerating] = useState(false);
  const busy =
    savingReceipt || documentBusy || syncing || data.isFetching || catalog.isFetching || generating;
  const verified = !!s && auditMatches(current, s.balance);
  const canExport =
    !!data.data &&
    !data.isError &&
    !props.isError &&
    !syncFailed &&
    !busy &&
    !audit.isFetching &&
    verified;
  const propertyTitle = selectedProperty ? propertyLabel(selectedProperty) : "";
  const [consolidatedOpen, setConsolidatedOpen] = useState(false);
  const [reportIds, setReportIds] = useState<string[]>([]);
  const pdfReady =
    !!data.data &&
    payoutPdfReadiness({
      competence: month,
      adminFeePercent: data.data.fee,
      reservations: data.data.res as PayoutPdfReservation[],
    });
  const runPdf = async (internal = false) => {
    if (!selectedProperty || !data.data || !canExport) return false;
    setGenerating(true);
    try {
      const fresh = await readAudit({ data: { month } });
      const checked = fresh.find((r) => r.implementationId === impl);
      if (
        !s ||
        !auditMatches(checked, s.balance) ||
        !checked?.snapshot ||
        checked.snapshot !==
          payoutSnapshot(
            month,
            selectedProperty.owner_id,
            data.data.fee,
            data.data.res,
            data.data.exp,
            data.data.tr,
          ) ||
        (!checked?.reportReady && s.isFinalBalance && checked?.state !== "paid")
      ) {
        await refresh();
        throw new Error("O fechamento mudou ou tem pendências. Confira os dados atualizados.");
      }
      const snapshot = data.data;
      const extras = await getPdfExtras(impl, month, selectedProperty.owner_id, snapshot.exp);
      const { downloadPayoutPdf } = await import("@/lib/pdf/payout-download");
      const internalReceipts = internal
        ? await receiptsFn({ data: { implementationId: impl, competence: month } })
        : [];
      if (internal && !internalReceipts.length)
        throw new Error("Nenhum comprovante disponível neste mês.");
      await downloadPayoutPdf(
        {
          property: propertyTitle,
          propertyCode: selectedProperty.code,
          ownerName: extras.ownerName,
          competence: month,
          adminFeePercent: snapshot.fee,
          reservations: snapshot.res as PayoutPdfReservation[],
          expenses: snapshot.exp,
          transfers: snapshot.tr,
        },
        extras.coverUrl,
        internalReceipts,
        extras.receipts,
      );
      toast.success(
        internal ? "Cópia interna com comprovantes gerada." : "PDF do proprietário gerado.",
      );
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF.");
      return false;
    } finally {
      setGenerating(false);
    }
  };

  const expensesPanel = impl && data.data && s && !data.isError && !props.isError && (
    <details
      className="pr-fold"
      key={["expenses", impl, month, receiptOwnerId, profile?.id].join(":")}
    >
      <summary>
        {editing ? "Recibos das despesas cadastradas" : "Despesas"} ({data.data.exp.length})
        <span>{brl(s.expenseTotal)} do proprietário</span>
      </summary>
      {data.data.exp.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma despesa neste mês.</p>
      ) : (
        <ul className="divide-y text-sm">
          {data.data.exp.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="text-xs">{br(e.occurred_on)}</span>
              <span className="min-w-0 flex-1 break-words">
                {CATEGORIES[e.category as keyof typeof CATEGORIES]} · {e.description}
                {!e.charged_to_owner && " (por conta da STAYO)"}
              </span>
              <b>{brl(e.amount_cents)}</b>
              {saveReceipt && receiptOwnerId && (
                <ExpenseReceipts
                  key={e.id + String(e.charged_to_owner)}
                  impl={impl}
                  month={month}
                  expense={e}
                  ownerId={receiptOwnerId}
                  save={saveReceipt}
                  disabled={busy}
                />
              )}
              {!editing && !busy && !data.data?.tr.length && (
                <Del onClick={() => remove("property_expenses", e.id)} />
              )}
            </li>
          ))}
        </ul>
      )}
      {!editing && !data.data.tr.length && (
        <ExpenseForm impl={impl} month={month} onSaved={refresh} saveReceipt={saveReceipt} />
      )}
    </details>
  );
  return (
    <div className={impl ? "payout-workspace pr-workspace" : "payout-workspace pa-workspace"}>
      <AdminPageHeader
        title={
          impl ? (period === "ano" ? "Resumo anual" : "Fechamento mensal") : "Fechamento mensal"
        }
        description={
          impl
            ? ""
            : catalog.data && !catalog.isError
              ? catalog.data.ready.length +
                " de " +
                catalog.data.activeCount +
                " imóveis do App com vínculo conferido"
              : "Repasses por imóvel"
        }
        actions={
          canOpenProperty && selectedProperty ? (
            <Link
              to="/implantacao/$id"
              params={{ id: impl }}
              className="admin-inline-link"
              aria-label={`Abrir ficha de ${propertyTitle}`}
            >
              Ficha do imóvel <ArrowUpRight size={15} />
            </Link>
          ) : (
            <Link to="/financeiro" className="admin-inline-link">
              Financeiro
            </Link>
          )
        }
      />
      {impl && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="ghost"
            disabled={syncing || generating || documentBusy}
            onClick={() => setImpl("")}
          >
            <ArrowLeft />
            Todos os imóveis
          </Button>
          {next && period === "mes" && (
            <Button
              variant="outline"
              disabled={syncing || generating || documentBusy}
              onClick={() => setImpl(next.id)}
            >
              Próxima pendência
              <ArrowRight />
            </Button>
          )}
        </div>
      )}
      <div className={`payout-filters${!impl ? " is-browsing" : ""}`}>
        <PayoutPropertySelection
          properties={props.data ?? []}
          covers={covers.data ?? {}}
          value={impl}
          disabled={props.isPending || props.isError || syncing || generating || documentBusy}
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
            disabled={syncing || generating || documentBusy}
            period={period}
            month={month}
            year={period === "ano" ? year : Number(month.slice(0, 4))}
            years={yearOptions}
            onMonth={(m) => {
              setMonth(m);
              setPeriod("mes");
            }}
            onYearTotal={(y) => {
              if (dirty && !window.confirm("Descartar alterações não salvas?")) return;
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
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void runSync()}
              aria-label="Atualizar reservas"
            >
              <RefreshCw className={syncing ? "animate-spin" : ""} />
              {syncing ? "Atualizando…" : "Atualizar"}
            </Button>
            {period === "mes" &&
              !editing &&
              data.data &&
              (!data.data.tr.length || current?.documentStatus?.closed) && (
                <Button
                  className="payout-primary"
                  disabled={busy}
                  onClick={() => setDocumentMode({ key: target, edit: true })}
                >
                  {current?.documentStatus?.closed
                    ? "Ver fechamento salvo"
                    : "Conferir e fechar mês"}
                </Button>
              )}
            {period === "mes" &&
              !editing &&
              !current?.documentStatus &&
              (current?.state !== "ready" ||
                !pdfReady ||
                !s?.isFinalBalance ||
                selectedProperty?.status !== "ativo" ||
                !selectedProperty.owner_id) && (
                <Button
                  className="payout-primary"
                  disabled={
                    !canExport ||
                    !!(s?.isFinalBalance && !current?.reportReady && current?.state !== "paid")
                  }
                  onClick={() => void runPdf()}
                  title={
                    !pdfReady || !s?.isFinalBalance
                      ? "Baixar relatório mensal parcial"
                      : "Baixar relatório mensal definitivo"
                  }
                >
                  <FileDown />
                  {generating
                    ? "Gerando PDF…"
                    : !pdfReady || !s?.isFinalBalance
                      ? "PDF parcial"
                      : "Gerar PDF"}
                </Button>
              )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Mais ações" disabled={busy}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canManageReceipts && period === "mes" && !!data.data?.tr.length && (
                  <DropdownMenuItem
                    disabled={
                      !canExport ||
                      !!(s?.isFinalBalance && !current?.reportReady && current?.state !== "paid")
                    }
                    onSelect={() => void runPdf(true)}
                  >
                    <FileDown />
                    Cópia interna com comprovantes
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => void runSync(false, true)}>
                  <RotateCcw />
                  Limpar e reimportar
                </DropdownMenuItem>
                {canImportOwners && (
                  <DropdownMenuItem onSelect={() => void runOwners()}>
                    <Users />
                    Importar proprietários vinculados
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link to="/financeiro">Voltar ao financeiro</Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {period === "mes" && catalog.data && !catalog.isError && (
        <PayoutTracking project={selectedProperty} />
      )}
      {!impl && !catalog.isError && !!catalog.data?.review.length && (
        <details className="rounded-lg border bg-muted p-3 text-sm">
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
        <details className="pr-fold" open={syncing || syncFailed}>
          <summary>
            {syncing
              ? "Atualizando reservas…"
              : syncFailed
                ? "Falha de atualização"
                : "Última atualização"}
          </summary>
          <PayoutSyncProgress
            results={visibleResults}
            months={syncMonths}
            syncing={syncing}
            onRetry={() => void runSync(true)}
          />
        </details>
      )}

      {!impl && (
        <PayoutIncidentBatch
          audit={audited}
          onBusy={setDocumentBusy}
          disabled={busy || !props.data || catalog.isError}
          openMonth={(id, mes) => {
            setPeriod("mes");
            void navigate({ search: { q: "", mes, imovel: id }, replace: true });
          }}
        />
      )}
      {impl &&
        !editing &&
        period === "mes" &&
        current?.documentStatus?.incidents &&
        !current.documentStatus.closed && (
          <p role="status" className="pa-warning">
            Há ocorrências em conferência. O saldo de origem não inclui a apuração. Revise o mês
            antes do repasse.
          </p>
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
      {!impl ? (
        <PayoutClosingReminder
          properties={props.data ?? []}
          month={month}
          covers={covers.data ?? {}}
          audit={propertyIds.length ? audited : []}
          search={q}
          onSearch={setSearch}
          filter={filter}
          onFilter={setFilter}
          onOpen={setImpl}
          onBatch={(ids) => {
            setReportIds(ids);
            setConsolidatedOpen(true);
          }}
          onRefresh={() => {
            void props.refetch();
            if (propertyIds.length) void audit.refetch();
          }}
          loading={catalog.isFetching || audit.isFetching}
          failed={props.isError || audit.isError}
        />
      ) : period === "ano" && selectedProperty ? (
        <PayoutAnnualView
          impl={impl}
          year={year}
          property={propertyTitle}
          propertyCode={selectedProperty.code}
          ownerId={selectedProperty.owner_id}
        />
      ) : editing && !data.isError && !props.isError ? (
        <>
          <PayoutMonthEditor
            units={(props.data ?? []).map((p) => ({ id: p.id, label: propertyLabel(p) }))}
            key={target}
            implementationId={impl}
            month={month}
            disabled={busy}
            syncFailed={syncFailed}
            onSource={() => setDocumentMode({ key: target, edit: false })}
            onSaved={() => void qc.invalidateQueries({ queryKey: ["payout", "closing", month] })}
            onDirty={setDirty}
            onBusy={setDocumentBusy}
          />
          {saveReceipt && !!data.data?.exp.length ? expensesPanel : null}
        </>
      ) : data.isError || props.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Não foi possível conferir todos os lançamentos.
          <Button variant="outline" onClick={() => void refresh()}>
            Tentar novamente
          </Button>
        </p>
      ) : !data.data || !s || !closing ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <>
          {!current ? (
            <div className="pa-warning" role="status">
              {audit.isFetching ? (
                "Conferindo reservas e valores…"
              ) : (
                <>
                  Conferência indisponível.{" "}
                  <Button variant="outline" onClick={() => void audit.refetch()}>
                    Tentar novamente
                  </Button>
                </>
              )}
            </div>
          ) : (
            <PayoutAuditDetail
              key={impl + month + audit.dataUpdatedAt}
              audit={current}
              month={month}
              disabled={busy || audit.isFetching}
              onSaved={refresh}
            />
          )}
          {current && current.balance != null && current.balance !== s.balance && (
            <p className="pa-warning" role="alert">
              O saldo mudou.{" "}
              <Button variant="outline" onClick={() => void refresh()}>
                Recarregar
              </Button>
            </p>
          )}
          {syncFailed && (
            <p role="alert" className="text-sm text-destructive">
              A atualização falhou. Estes são os dados anteriores. Tente novamente antes de emitir o
              relatório.
            </p>
          )}
          <PayoutMonthReview
            key={impl + month}
            projectId={impl}
            month={month}
            rows={data.data.res as ReservationRow[]}
            percent={data.data.fee}
            closing={closing}
            audit={current}
            sourcePending={!verified || syncFailed}
            withhold={
              !current ||
              current.sourceMismatch ||
              (current.balance != null && current.balance !== s.balance)
            }
            locked={data.data.tr.length > 0 || busy}
            onDelete={(id) => remove("payout_reservations", id)}
            onSaved={refresh}
          />
          {!data.data.tr.length && !busy && (
            <details className="pr-fold" key={"new" + impl + month}>
              <summary>Adicionar reserva ou taxa</summary>
              <div className="payout-reservation-actions flex flex-wrap gap-2">
                <PayoutItemEditor
                  projectId={impl}
                  month={month}
                  fee={data.data.fee}
                  onSaved={refresh}
                />
                <ReservationForm impl={impl} flow="stayo" month={month} onSaved={refresh} />
                <ReservationForm impl={impl} flow="platform_auto" month={month} onSaved={refresh} />
              </div>
            </details>
          )}
          {expensesPanel}
          {data.data.tr.length > 0 && (
            <ul className="mt-3 divide-y text-sm">
              <li className="text-xs text-muted-foreground">
                Mês protegido por repasse registrado
              </li>
              {data.data.tr.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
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
            key={[impl, month, data.dataUpdatedAt].join("-")}
            complete={
              verified &&
              !audit.isFetching &&
              (current?.state === "ready" || current?.state === "paid") &&
              s.isFinalBalance &&
              pdfReady &&
              !syncing &&
              !syncFailed &&
              !data.isFetching &&
              selectedProperty?.status === "ativo" &&
              !!selectedProperty.owner_id
            }
            pendingCount={s.pendingRecords.length}
            generating={generating}
            onDownload={() => runPdf()}
            onSaved={refresh}
            ownerId={selectedProperty?.owner_id ?? null}
            propertyName={propertyTitle}
          />
        </>
      )}
    </div>
  );
}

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
  saveReceipt,
}: {
  impl: string;
  month: string;
  onSaved: () => void;
  saveReceipt: SaveReceipt | null;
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
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<ReceiptChoice | null>(null);
  const [start, end] = monthRange(month);
  const close = () => {
    setF(blank);
    setChoice(null);
    setOpen(false);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const v = toCents(f.value);
    if (v <= 0 || !f.desc.trim()) {
      toast.error("Informe a descrição e um valor positivo.");
      return;
    }
    if (f.date < start || f.date > end) {
      toast.error("A despesa precisa estar no mês selecionado.");
      return;
    }
    setBusy(true);
    let expenseId: string;
    try {
      const { data, error } = await db()
        .from("property_expenses")
        .insert({
          implementation_id: impl,
          occurred_on: f.date,
          category: f.cat,
          description: f.desc.trim(),
          amount_cents: v,
          charged_to_owner: f.owner,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error();
      expenseId = data.id;
    } catch {
      setBusy(false);
      toast.error("Não foi possível confirmar o cadastro. Confira a lista de despesas.");
      onSaved();
      return;
    }
    // Se o anexo falhar, o cadastro já existe. Repetir somente a etapa de anexo.
    try {
      if (choice && saveReceipt)
        await saveReceipt(expenseId, { file: choice.file, share: choice.share && f.owner });
      toast.success(choice && saveReceipt ? "Despesa e recibo salvos." : "Despesa salva.");
    } catch {
      toast.warning("Despesa salva. Confira o anexo em Recibos na despesa cadastrada.");
    } finally {
      setBusy(false);
      close();
      onSaved();
    }
  };
  if (!open)
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Plus size={16} />
        Lançar despesa
      </Button>
    );
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-4">
        <F label="Data">
          <Input
            type="date"
            min={start}
            max={end}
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
            onChange={(e) => {
              setF({ ...f, owner: e.target.checked });
              if (choice) setChoice({ ...choice, share: false });
            }}
          />
          Descontar do proprietário
        </label>
        {saveReceipt && (
          <ExpenseReceiptPicker
            choice={choice}
            onChange={setChoice}
            owner={f.owner}
            disabled={busy}
          />
        )}
        <div className="flex gap-2 sm:col-span-4">
          <Button disabled={busy}>{busy ? "Salvando…" : "Salvar despesa"}</Button>
          <Button type="button" variant="ghost" onClick={close}>
            Cancelar
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
