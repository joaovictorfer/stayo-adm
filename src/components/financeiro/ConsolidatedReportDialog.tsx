import { payoutSnapshot } from "@/lib/payout-snapshot";
import { auditMatches } from "@/lib/payout-audit";
import { readPayoutAudit } from "@/lib/stayo-central/payout-audit.functions";
import { computeStatement, isStatementExcluded, payoutFee } from "@/lib/payout-statement";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  FileDown,
  Plus,
  Trash2,
  EyeOff,
  Eye,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Circle,
  Files,
  File,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { syncCentralReservations } from "@/lib/stayo-central/sync.functions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { MoneyCentsInput } from "@/components/ui/money-input";
import { MonthPicker } from "@/components/ui/month-picker";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import { propertyLabel } from "@/lib/property-label";
import {
  buildConsolidated,
  splitDeduction,
  type ConsolidatedEdits,
  type ConsolidatedProperty,
  type ConsolidatedReservation,
} from "@/lib/payout-consolidated";
import { payoutItemLabels } from "@/lib/api/core-client";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { payoutReportBatches } from "@/lib/payout-report-batches";

type Prop = {
  id: string;
  code: string;
  nickname: string | null;
  condominium_name: string | null;
  unit: string | null;
  owner_id: string | null;
};
const brl = (c: number) =>
  (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d: string) => d.split("-").reverse().join("/");
const db = () => {
  const c = getSupabaseBrowserClient();
  if (!c) throw new Error("Indisponível");
  return c;
};
const range = (m: string) => {
  const [y = 2026, mo = 1] = m.split("-").map(Number);
  return [`${m}-01`, new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)] as const;
};

/** Consolidated report: deductions are real owner expenses (they lower the Pix); every other edit is document-only. */
export function ConsolidatedReportDialog({
  open,
  onOpenChange,
  properties,
  initialMonth,
  initialIds = [],
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  properties: Prop[];
  initialMonth: string;
  initialIds?: string[];
}) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(initialMonth);
  const [ids, setIds] = useState<string[]>(initialIds);
  const [preferredFormat, setFormat] = useState<"unified" | "separate">("separate");
  const [deduction, setDeduction] = useState({ total: 0, desc: "Taxa de implantação" });
  const [saving, setSaving] = useState(false);
  const readAudit = useServerFn(readPayoutAudit);
  const sync = useServerFn(syncCentralReservations);
  const [importing, setImporting] = useState(false);
  const [importRows, setImportRows] = useState<
    {
      id: string;
      name: string;
      status: "waiting" | "running" | "done" | "failed";
      detail?: string;
    }[]
  >([]);
  const [generating, setGenerating] = useState(false);
  const [edits, setEdits] = useState<ConsolidatedEdits>({ hidden: [], overrides: {}, extras: [] });
  const selected = properties.filter((p) => ids.includes(p.id));
  const singleOwner =
    !!selected[0]?.owner_id && selected.every((p) => p.owner_id === selected[0]?.owner_id);
  const resetSelectionDraft = () => {
    setImportRows([]);
    setEdits({});
    setDeduction({ total: 0, desc: "Taxa de implantação" });
  };
  const format = singleOwner ? preferredFormat : "separate";
  const data = useQuery({
    enabled: open && ids.length > 0,
    queryKey: ["payout-consolidated", [...ids].sort(), month],
    queryFn: async () => {
      const c = db();
      const [from, to] = range(month);
      const ownerIds = selected.map((p) => p.owner_id).filter((x): x is string => !!x);
      const [res, exp, tr, cond, own] = await Promise.all([
        c
          .from("payout_statement_rows")
          .select("*", { count: "exact" })
          .in("implementation_id", ids)
          .gte("checkin_date", from)
          .lte("checkin_date", to)
          .order("checkin_date"),
        c
          .from("property_expenses")
          .select("*", { count: "exact" })
          .in("implementation_id", ids)
          .gte("occurred_on", from)
          .lte("occurred_on", to)
          .order("occurred_on"),
        c
          .from("payout_transfers")
          .select("*", { count: "exact" })
          .in("implementation_id", ids)
          .eq("competence", month),
        c
          .from("implementation_contract_conditions")
          .select("implementation_id,administration_fee")
          .in("implementation_id", ids),
        ownerIds.length
          ? c.from("owner_records").select("id,name").in("id", ownerIds)
          : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
      ]);
      for (const r of [res, exp, tr, cond, own]) if (r.error) throw r.error;
      if ([res, exp, tr].some((r) => r.count == null || r.data?.length !== r.count))
        throw new Error("Leitura incompleta dos lançamentos de repasse.");
      return selected.map((p): ConsolidatedProperty => ({
        id: p.id,
        name: propertyLabel(p),
        code: p.code,
        ownerId: p.owner_id,
        ownerName: own.data?.find((o) => o.id === p.owner_id)?.name ?? null,
        adminFeePercent: payoutFee(
          cond.data?.find((x) => x.implementation_id === p.id)?.administration_fee,
        ),
        reservations: (res.data ?? []).filter(
          (r) => r.implementation_id === p.id,
        ) as unknown as ConsolidatedReservation[],
        expenses: (exp.data ?? []).filter((e) => e.implementation_id === p.id),
        transfers: (tr.data ?? []).filter((t) => t.implementation_id === p.id),
      }));
    },
  });
  const editable = singleOwner && selected.length === ids.length;
  const paid = data.data?.some((p) => p.transfers.length > 0);
  const result = useMemo(
    () => (data.data ? buildConsolidated(month, data.data, editable ? edits : {}) : null),
    [data.data, month, edits, editable],
  );
  const shares = splitDeduction(deduction.total, selected.length);
  const toggle = (id: string) =>
    setIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  const setOverride = (id: string, key: "stayo" | "owner", cents: number) =>
    setEdits((e) => ({
      ...e,
      overrides: { ...e.overrides, [id]: { ...e.overrides?.[id], [key]: cents } },
    }));
  const clearOverride = (id: string) =>
    setEdits((e) => {
      const o = { ...e.overrides };
      delete o[id];
      return { ...e, overrides: o };
    });
  const toggleHidden = (id: string) =>
    setEdits((e) => ({
      ...e,
      hidden: e.hidden?.includes(id) ? e.hidden.filter((x) => x !== id) : [...(e.hidden ?? []), id],
    }));

  const recordDeduction = async () => {
    if (
      !editable ||
      paid ||
      !data.data ||
      data.isError ||
      data.isFetching ||
      !deduction.total ||
      !selected.length
    ) {
      toast.error("Informe o valor e os imóveis.");
      return;
    }
    const parts = selected.map((p, i) => `${propertyLabel(p)}: ${brl(shares[i] ?? 0)}`).join("\n");
    if (
      !confirm(
        `Registrar o abatimento "${deduction.desc}" como despesa do proprietário em ${month}? Ele reduz o saldo a repassar e o Pix.\n\n${parts}`,
      )
    )
      return;
    setSaving(true);
    try {
      const [, last] = range(month);
      const { error } = await db()
        .from("property_expenses")
        .insert(
          selected
            .map((p, i) => ({
              implementation_id: p.id,
              occurred_on: last,
              category: "implantacao",
              description: deduction.desc.trim() || "Taxa de implantação",
              amount_cents: shares[i] ?? 0,
              charged_to_owner: true,
            }))
            .filter((r) => r.amount_cents > 0),
        );
      if (error) throw error;
      toast.success("Abatimento registrado nos imóveis.");
      setDeduction((d) => ({ ...d, total: 0 }));
      await qc.invalidateQueries({ queryKey: ["payout", "closing"] });
      await qc.invalidateQueries({ queryKey: ["payout-consolidated"] });
      for (const p of selected) void qc.invalidateQueries({ queryKey: ["payout", p.id] });
    } catch {
      toast.error("Não foi possível registrar o abatimento.");
    } finally {
      setSaving(false);
    }
  };
  const generate = async () => {
    if (!data.data || failedImports > 0 || selected.length !== ids.length) return;
    setGenerating(true);
    try {
      const fresh = await readAudit({ data: { month } });
      for (const p of data.data) {
        const a = fresh.find((row) => row.implementationId === p.id);
        const s = computeStatement(
          month,
          p.adminFeePercent,
          p.reservations,
          p.expenses,
          p.transfers,
        );
        if (
          !auditMatches(a, s.balance) ||
          !a?.snapshot ||
          a.snapshot !==
            payoutSnapshot(
              month,
              p.ownerId,
              p.adminFeePercent,
              p.reservations,
              p.expenses,
              p.transfers,
            ) ||
          (!a?.reportReady && a?.state !== "paid")
        ) {
          await qc.invalidateQueries({ queryKey: ["payout", "closing"] });
          throw new Error(p.name + " • Confira as pendências antes de gerar os relatórios.");
        }
      }
      const { downloadConsolidatedPayoutPdf } = await import("@/lib/pdf/payout-download");
      const batches = payoutReportBatches(
        data.data,
        editable ? edits : {},
        singleOwner ? format : "separate",
      );
      for (const batch of batches)
        await downloadConsolidatedPayoutPdf(
          { competence: month, ...batch },
          format === "separate" ? (batch.properties[0]?.name ?? "imovel") : "consolidado",
        );
      toast.success(
        format === "separate"
          ? `${batches.length} PDFs gerados, um por imóvel.`
          : "PDF unificado gerado.",
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF.");
    } finally {
      setGenerating(false);
    }
  };

  const importAll = async (retry = false) => {
    const list = retry
      ? selected.filter((p) => importRows.some((r) => r.id === p.id && r.status === "failed"))
      : [...selected];
    if (
      !list.length ||
      !confirm(
        "Atualizar todas as reservas de " +
          list.length +
          " imóvel(is) no mês? Isso pode criar tarefas de limpeza para as próximas saídas.",
      )
    )
      return;
    setImporting(true);
    const nextRows = list.map((p) => ({
      id: p.id,
      name: propertyLabel(p),
      status: "waiting" as const,
    }));
    setImportRows((previous) =>
      retry ? previous.map((r) => nextRows.find((n) => n.id === r.id) ?? r) : nextRows,
    );
    const failed: string[] = [];
    let imported = 0,
      updated = 0;
    try {
      for (const p of list) {
        setImportRows((rows) =>
          rows.map((row) =>
            row.id === p.id
              ? { ...row, status: "running", detail: "Consultando reservas e conferindo valores…" }
              : row,
          ),
        );
        try {
          const r = await sync({ data: { implementationId: p.id, month } });
          if (!r.ok || r.failed > 0)
            throw new Error("Há consultas pendentes. Dados anteriores preservados nas falhas.");
          imported += r.imported;
          updated += r.updated;
          setImportRows((rows) =>
            rows.map((row) =>
              row.id === p.id
                ? {
                    ...row,
                    status: "done",
                    detail: `${r.found} reservas · ${r.imported} novas · ${r.updated} atualizadas`,
                  }
                : row,
            ),
          );
        } catch {
          failed.push(propertyLabel(p));
          setImportRows((rows) =>
            rows.map((row) =>
              row.id === p.id
                ? { ...row, status: "failed", detail: "Consulta incompleta · tente novamente" }
                : row,
            ),
          );
        }
      }
      await qc.invalidateQueries({ queryKey: ["payout-consolidated"] });
      await qc.invalidateQueries({ queryKey: ["payout", "closing"] });
      for (const p of list) {
        void qc.invalidateQueries({ queryKey: ["payout", p.id] });
        void qc.invalidateQueries({ queryKey: ["payout-annual", p.id] });
      }
      for (const key of ["op-movements", "op-cleaning", "op-tasks"])
        void qc.invalidateQueries({ queryKey: [key] });
      if (failed.length) toast.error(`Importação incompleta em: ${failed.join(", ")}.`);
      else toast.success(`Reservas importadas: ${imported} novas, ${updated} atualizadas.`);
    } finally {
      setImporting(false);
    }
  };
  const busy = importing || generating || saving;
  const done = importRows.filter((r) => r.status === "done" || r.status === "failed").length;
  const failedImports = importRows.filter((r) => r.status === "failed").length;

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Preparar relatórios de repasse</DialogTitle>
          <DialogDescription>
            {selected.length} imóveis · competência pela entrada da reserva
          </DialogDescription>
        </DialogHeader>

        <section className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
            <h3 className="self-end text-sm font-semibold">1. Imóveis</h3>
            <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
              Mês de referência
              <MonthPicker
                aria-label="Mês do relatório conjunto"
                value={month}
                disabled={busy}
                onValueChange={(value) => {
                  setMonth(value);
                  resetSelectionDraft();
                }}
              />
            </label>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {properties.map((p) => (
              <label
                key={p.id}
                className="flex min-w-0 items-center gap-2 rounded-md border p-2 text-sm"
              >
                <Checkbox
                  checked={ids.includes(p.id)}
                  disabled={busy}
                  onCheckedChange={() => {
                    toggle(p.id);
                    resetSelectionDraft();
                  }}
                  aria-label={`Incluir ${propertyLabel(p)}`}
                />
                <span className="min-w-0 truncate">{propertyLabel(p)}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setIds(ids.length === properties.length ? [] : properties.map((p) => p.id));
                resetSelectionDraft();
              }}
            >
              {ids.length === properties.length ? "Limpar seleção" : "Selecionar todos"}
            </Button>
            <Button size="sm" disabled={!ids.length || busy} onClick={() => void importAll()}>
              <RefreshCw className={importing ? "motion-safe:animate-spin" : ""} />
              {importing
                ? "Importando reservas…"
                : `Importar reservas de ${ids.length} ${ids.length === 1 ? "imóvel" : "imóveis"}`}
            </Button>
          </div>
          {importRows.length > 0 && (
            <div
              className="grid gap-3 border-y py-4"
              aria-label="Andamento da importação"
              aria-live="polite"
            >
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold">
                  {importing
                    ? "Importação em andamento"
                    : failedImports
                      ? "Importação com pendências"
                      : "Importação concluída"}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {done}/{importRows.length} imóveis ·{" "}
                  {Math.round((done / importRows.length) * 100)}%
                </span>
              </div>
              <Progress
                value={(done / importRows.length) * 100}
                aria-label="Progresso por imóvel"
                className="h-2"
              />
              <ul className="grid gap-2 sm:grid-cols-2">
                {importRows.map((row) => (
                  <li
                    key={row.id}
                    className="flex min-w-0 items-center gap-3 rounded-md border bg-muted/20 p-3 motion-safe:transition-colors"
                  >
                    {row.status === "running" ? (
                      <RefreshCw className="size-4 shrink-0 text-primary motion-safe:animate-spin" />
                    ) : row.status === "done" ? (
                      <CheckCircle2 className="size-4 shrink-0 text-primary" />
                    ) : row.status === "failed" ? (
                      <AlertTriangle className="size-4 shrink-0 text-destructive" />
                    ) : (
                      <Circle className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{row.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {row.detail ?? "Aguardando"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {!importing && failedImports > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={busy}
                  onClick={() => void importAll(true)}
                >
                  <RefreshCw />
                  Repetir imóveis com falha
                </Button>
              )}
            </div>
          )}
        </section>

        {ids.length > 0 && !editable && (
          <p className="text-sm text-muted-foreground" role="status">
            Os PDFs serão separados por imóvel. Para incluir abatimentos ou observações em conjunto,
            selecione imóveis de um único proprietário confirmado.
          </p>
        )}
        {editable && (
          <>
            <section className="grid gap-3 border-y py-4">
              <h3 className="text-sm font-semibold">2. Abatimento (reduz o saldo e o Pix)</h3>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
                <Input
                  aria-label="Descrição do abatimento"
                  value={deduction.desc}
                  onChange={(e) => setDeduction((d) => ({ ...d, desc: e.target.value }))}
                />
                <MoneyCentsInput
                  aria-label="Valor total do abatimento"
                  cents={deduction.total}
                  onCentsChange={(c) => setDeduction((d) => ({ ...d, total: c }))}
                />
                <Button
                  disabled={
                    busy ||
                    !deduction.total ||
                    paid ||
                    !data.data ||
                    data.isFetching ||
                    data.isError
                  }
                  onClick={() => void recordDeduction()}
                >
                  {saving ? "Registrando…" : "Registrar abatimento"}
                </Button>
              </div>
              {deduction.total > 0 && (
                <p className="text-xs text-muted-foreground">
                  Divisão:{" "}
                  {selected.map((p, i) => `${propertyLabel(p)} ${brl(shares[i] ?? 0)}`).join(" · ")}
                </p>
              )}
            </section>

            <details className="min-w-0">
              <summary className="cursor-pointer text-sm font-semibold">
                3. Personalizar o PDF{" "}
                {edits.title ||
                edits.notes ||
                edits.declarations ||
                edits.hidden?.length ||
                edits.extras?.length ||
                Object.keys(edits.overrides ?? {}).length
                  ? "· Com alterações"
                  : "(opcional)"}
              </summary>
              <div className="mt-3 grid gap-3">
                <p className="text-xs text-muted-foreground">
                  Só muda este documento. Para alterar o saldo, ajuste a reserva. Ao trocar o mês ou
                  os imóveis, a personalização será descartada.
                </p>
                <Input
                  aria-label="Título do relatório"
                  placeholder="Título (padrão: Relatório consolidado de repasse)"
                  value={edits.title ?? ""}
                  onChange={(e) => setEdits((x) => ({ ...x, title: e.target.value }))}
                />
                {data.isPending ? (
                  <p className="text-sm text-muted-foreground">Carregando reservas…</p>
                ) : data.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    Não foi possível carregar os imóveis.
                  </p>
                ) : (
                  data.data?.map((p) => {
                    const rows = p.reservations.filter(
                      (r) => !isStatementExcluded(r) && r.checkin_date.startsWith(month),
                    );
                    return (
                      <div key={p.id} className="grid gap-2 rounded-lg border p-3">
                        <p className="text-sm font-semibold">
                          {p.name} · {p.code}
                        </p>
                        {!rows.length && (
                          <p className="text-xs text-muted-foreground">
                            Nenhuma reserva neste mês.
                          </p>
                        )}
                        {rows.map((r) => {
                          const hidden = edits.hidden?.includes(r.id);
                          const row = result?.sections
                            .find((s) => s.property.id === p.id)
                            ?.rows.find((x) => x.id === r.id);
                          return (
                            <div
                              key={r.id}
                              className={`grid gap-2 rounded-md bg-muted/40 p-2 text-xs ${hidden ? "opacity-50" : ""}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="min-w-0 break-words">
                                  <b>
                                    {r.closing_kind && r.closing_kind !== "note"
                                      ? payoutItemLabels[r.closing_kind]
                                      : r.channel === "direta"
                                        ? "Direta"
                                        : r.channel === "airbnb"
                                          ? "Airbnb"
                                          : r.channel === "booking"
                                            ? "Booking"
                                            : r.channel === "decolar"
                                              ? "Decolar"
                                              : "Outro"}
                                  </b>{" "}
                                  · {r.reservation_code || "Sem código"} · {br(r.checkin_date)} a{" "}
                                  {br(r.checkout_date)}
                                </span>
                                <span className="flex flex-wrap gap-1">
                                  {edits.overrides?.[r.id] && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => clearOverride(r.id)}
                                    >
                                      Desfazer valores
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => toggleHidden(r.id)}
                                    aria-label={hidden ? "Mostrar no PDF" : "Esconder do PDF"}
                                  >
                                    {hidden ? <Eye /> : <EyeOff />}
                                    {hidden ? "Mostrar" : "Esconder"}
                                  </Button>
                                </span>
                              </div>
                              {!hidden &&
                                row &&
                                (row.pct === null ? (
                                  <p>Taxa de administração a confirmar.</p>
                                ) : (
                                  <div className="grid gap-2 sm:grid-cols-2">
                                    {(["stayo", "owner"] as const).map((k) => (
                                      <label key={k} className="grid gap-1 text-muted-foreground">
                                        {k === "stayo"
                                          ? `STAYO (${row.pct}%)`
                                          : `Proprietário (${100 - row.pct!}%)`}
                                        <MoneyCentsInput
                                          aria-label={`${k} de ${r.reservation_code || "reserva sem código"}`}
                                          cents={row[k] ?? 0}
                                          onCentsChange={(c) => setOverride(r.id, k, c)}
                                        />
                                      </label>
                                    ))}
                                  </div>
                                ))}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })
                )}

                <div className="grid gap-2 rounded-lg border p-3">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center">
                    <p className="text-sm font-semibold">Linhas extras (só no documento)</p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEdits((e) => ({
                          ...e,
                          extras: [
                            ...(e.extras ?? []),
                            { id: crypto.randomUUID(), label: "", cents: 0 },
                          ],
                        }))
                      }
                    >
                      <Plus />
                      Adicionar
                    </Button>
                  </div>
                  {(edits.extras ?? []).map((x) => (
                    <div
                      key={x.id}
                      className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_160px_auto]"
                    >
                      <Input
                        aria-label="Descrição da linha extra"
                        placeholder="Descrição"
                        value={x.label}
                        onChange={(e) =>
                          setEdits((s) => ({
                            ...s,
                            extras: (s.extras ?? []).map((y) =>
                              y.id === x.id ? { ...y, label: e.target.value } : y,
                            ),
                          }))
                        }
                      />
                      <select
                        aria-label="Tipo da linha extra"
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                        value={x.cents < 0 ? "debito" : "credito"}
                        onChange={(e) =>
                          setEdits((s) => ({
                            ...s,
                            extras: (s.extras ?? []).map((y) =>
                              y.id === x.id
                                ? {
                                    ...y,
                                    cents:
                                      Math.abs(y.cents) * (e.target.value === "debito" ? -1 : 1),
                                  }
                                : y,
                            ),
                          }))
                        }
                      >
                        <option value="credito">Crédito (+)</option>
                        <option value="debito">Débito (−)</option>
                      </select>
                      <MoneyCentsInput
                        aria-label="Valor da linha extra"
                        cents={Math.abs(x.cents)}
                        onCentsChange={(c) =>
                          setEdits((s) => ({
                            ...s,
                            extras: (s.extras ?? []).map((y) =>
                              y.id === x.id ? { ...y, cents: y.cents < 0 ? -c : c } : y,
                            ),
                          }))
                        }
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Remover linha extra"
                        onClick={() =>
                          setEdits((s) => ({
                            ...s,
                            extras: (s.extras ?? []).filter((y) => y.id !== x.id),
                          }))
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  ))}
                </div>
                <Textarea
                  aria-label="Observações finais"
                  placeholder="Observações finais (opcional)"
                  value={edits.notes ?? ""}
                  onChange={(e) => setEdits((x) => ({ ...x, notes: e.target.value }))}
                />
                <Textarea
                  aria-label="Declarações"
                  placeholder="Declarações opcionais, uma por linha"
                  value={edits.declarations ?? ""}
                  onChange={(e) => setEdits((x) => ({ ...x, declarations: e.target.value }))}
                />
              </div>
            </details>

            {result && (
              <section className="grid gap-1 rounded-lg bg-muted p-3 text-sm">
                <p>
                  Saldo para o Pix{" "}
                  <b>{result.unresolved ? "A conciliar" : brl(result.totals.realBalance)}</b>
                </p>
                {result.extrasTotal !== 0 && (
                  <p>
                    Linhas extras do documento: <b>{brl(result.extrasTotal)}</b>
                  </p>
                )}
                <p>
                  Total no PDF:{" "}
                  <b>{result.unresolved ? "A conciliar" : brl(result.totals.documentBalance)}</b>
                  {result.partial ? " · preliminar, há pendências" : ""}
                </p>
              </section>
            )}
          </>
        )}

        <section className="grid gap-3 border-t pt-4">
          <h3 className="text-sm font-semibold">Formato dos relatórios</h3>
          <RadioGroup
            value={format}
            onValueChange={(value) => {
              if (value === "unified" || value === "separate") setFormat(value);
            }}
            disabled={busy}
            className="grid gap-2 sm:grid-cols-2"
          >
            <label className="flex items-center gap-3 rounded-md border p-3 text-sm">
              <RadioGroupItem value="unified" disabled={!singleOwner} />
              <File className="size-4 text-primary" />
              <span>
                <span className="block font-semibold">PDF unificado</span>
                <span className="text-xs text-muted-foreground">
                  Apenas para imóveis do mesmo proprietário confirmado
                </span>
              </span>
            </label>
            <label className="flex items-center gap-3 rounded-md border p-3 text-sm">
              <RadioGroupItem value="separate" />
              <Files className="size-4 text-primary" />
              <span>
                <span className="block font-semibold">PDFs separados</span>
                <span className="text-xs text-muted-foreground">Um documento por imóvel</span>
              </span>
            </label>
          </RadioGroup>
        </section>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Fechar
          </Button>
          <Button
            disabled={
              !data.data ||
              data.isFetching ||
              data.isError ||
              busy ||
              !ids.length ||
              failedImports > 0 ||
              selected.length !== ids.length
            }
            onClick={() => void generate()}
          >
            <FileDown />
            {generating
              ? "Gerando…"
              : format === "separate"
                ? `Gerar ${ids.length} PDFs separados`
                : "Gerar PDF unificado"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
