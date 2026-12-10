import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileDown, Plus, Trash2, EyeOff, Eye, RefreshCw } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { syncCentralReservations } from "@/lib/stayo-central/sync.functions";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { MoneyCentsInput } from "@/components/ui/money-input";
import { MonthPicker } from "@/components/ui/month-picker";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import { propertyLabel } from "@/lib/property-label";
import { buildConsolidated, splitDeduction, type ConsolidatedEdits, type ConsolidatedProperty, type ConsolidatedReservation } from "@/lib/payout-consolidated";
import { payoutPdfDocument } from "@/lib/pdf/payout-pdf";

type Prop = { id: string; code: string; nickname: string | null; condominium_name: string | null; unit: string | null; owner_id: string | null };
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d: string) => d.split("-").reverse().join("/");
const db = () => { const c = getSupabaseBrowserClient(); if (!c) throw new Error("Indisponível"); return c; };
const range = (m: string) => { const [y = 2026, mo = 1] = m.split("-").map(Number); return [`${m}-01`, new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)] as const; };

/** Consolidated report: deductions are real owner expenses (they lower the Pix); every other edit is document-only. */
export function ConsolidatedReportDialog({ open, onOpenChange, properties, initialMonth }: { open: boolean; onOpenChange: (v: boolean) => void; properties: Prop[]; initialMonth: string }) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(initialMonth);
  const [ids, setIds] = useState<string[]>([]);
  const [deduction, setDeduction] = useState({ total: 0, desc: "Taxa de implantação" });
  const [saving, setSaving] = useState(false);
  const sync = useServerFn(syncCentralReservations);
  const [importing, setImporting] = useState<{ done: number; total: number; failed: string[] } | null>(null);
  const [generating, setGenerating] = useState(false);
  const [edits, setEdits] = useState<ConsolidatedEdits>({ hidden: [], overrides: {}, extras: [] });
  const selected = properties.filter(p => ids.includes(p.id));
  const data = useQuery({ enabled: open && ids.length > 0, queryKey: ["payout-consolidated", [...ids].sort(), month], queryFn: async () => {
    const c = db(); const [from, to] = range(month);
    const ownerIds = selected.map(p => p.owner_id).filter((x): x is string => !!x);
    const [res, exp, tr, cond, own] = await Promise.all([
      c.from("payout_reservations").select("*").in("implementation_id", ids).gte("checkin_date", from).lte("checkin_date", to).order("checkin_date"),
      c.from("property_expenses").select("*").in("implementation_id", ids).gte("occurred_on", from).lte("occurred_on", to).order("occurred_on"),
      c.from("payout_transfers").select("*").in("implementation_id", ids).eq("competence", month),
      c.from("implementation_contract_conditions").select("implementation_id,administration_fee").in("implementation_id", ids),
      ownerIds.length ? c.from("owner_records").select("id,name").in("id", ownerIds) : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
    ]);
    for (const r of [res, exp, tr, cond, own]) if (r.error) throw r.error;
    return selected.map((p): ConsolidatedProperty => ({
      id: p.id, name: propertyLabel(p), code: p.code,
      ownerName: own.data?.find(o => o.id === p.owner_id)?.name ?? null,
      adminFeePercent: Number(cond.data?.find(x => x.implementation_id === p.id)?.administration_fee ?? 20),
      reservations: (res.data ?? []).filter(r => r.implementation_id === p.id) as unknown as ConsolidatedReservation[],
      expenses: (exp.data ?? []).filter(e => e.implementation_id === p.id),
      transfers: (tr.data ?? []).filter(t => t.implementation_id === p.id),
    }));
  } });
  const result = useMemo(() => data.data ? buildConsolidated(month, data.data, edits) : null, [data.data, month, edits]);
  const shares = splitDeduction(deduction.total, selected.length);
  const toggle = (id: string) => setIds(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]);
  const setOverride = (id: string, key: "base" | "stayo" | "owner", cents: number) => setEdits(e => ({ ...e, overrides: { ...e.overrides, [id]: { ...e.overrides?.[id], [key]: cents } } }));
  const clearOverride = (id: string) => setEdits(e => { const o = { ...e.overrides }; delete o[id]; return { ...e, overrides: o }; });
  const toggleHidden = (id: string) => setEdits(e => ({ ...e, hidden: e.hidden?.includes(id) ? e.hidden.filter(x => x !== id) : [...(e.hidden ?? []), id] }));

  const recordDeduction = async () => {
    if (!deduction.total || !selected.length) { toast.error("Informe o valor e os imóveis."); return; }
    const parts = selected.map((p, i) => `${propertyLabel(p)}: ${brl(shares[i] ?? 0)}`).join("\n");
    if (!confirm(`Registrar o abatimento "${deduction.desc}" como despesa do proprietário em ${month}? Ele reduz o saldo a repassar e o Pix.\n\n${parts}`)) return;
    setSaving(true);
    try {
      const [, last] = range(month);
      const { error } = await db().from("property_expenses").insert(selected.map((p, i) => ({ implementation_id: p.id, occurred_on: last, category: "implantacao", description: deduction.desc.trim() || "Taxa de implantação", amount_cents: shares[i] ?? 0, charged_to_owner: true })).filter(r => r.amount_cents > 0));
      if (error) throw error;
      toast.success("Abatimento registrado nos imóveis.");
      setDeduction(d => ({ ...d, total: 0 }));
      await qc.invalidateQueries({ queryKey: ["payout-consolidated"] });
      for (const p of selected) void qc.invalidateQueries({ queryKey: ["payout", p.id] });
    } catch { toast.error("Não foi possível registrar o abatimento."); } finally { setSaving(false); }
  };
  const generate = async () => {
    if (!data.data) return;
    setGenerating(true);
    try {
      const { downloadConsolidatedPayoutPdf } = await import("@/lib/pdf/payout-download");
      await downloadConsolidatedPayoutPdf({ competence: month, properties: data.data, edits });
      toast.success("PDF consolidado gerado.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF."); } finally { setGenerating(false); }
  };

  const importAll = async () => {
    const list = [...selected];
    setImporting({ done: 0, total: list.length, failed: [] });
    const failed: string[] = []; let imported = 0, updated = 0;
    for (const [i, p] of list.entries()) {
      try { const r = await sync({ data: { implementationId: p.id, month } }); if (!r.ok) failed.push(propertyLabel(p)); else { imported += r.imported; updated += r.updated; } }
      catch { failed.push(propertyLabel(p)); }
      setImporting({ done: i + 1, total: list.length, failed: [...failed] });
    }
    await qc.invalidateQueries({ queryKey: ["payout-consolidated"] });
    for (const p of list) void qc.invalidateQueries({ queryKey: ["payout", p.id] });
    if (failed.length) toast.error(`Falhou em: ${failed.join(", ")}. Os valores anteriores foram mantidos.`);
    else toast.success(`Reservas importadas: ${imported} novas, ${updated} atualizadas.`);
    setImporting(null);
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>Relatório conjunto de repasse</DialogTitle>
        <DialogDescription>Escolha um ou vários imóveis, importe as reservas do mês, gere o relatório e registre abatimentos e ajuste o que vai sair no PDF. Os ajustes do documento não alteram os cadastros.</DialogDescription></DialogHeader>

      <section className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
          <h3 className="self-end text-sm font-semibold">1. Imóveis</h3>
          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">Mês de referência<MonthPicker aria-label="Mês do relatório conjunto" value={month} onValueChange={setMonth} /></label>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">{properties.map(p => <label key={p.id} className="flex min-w-0 items-center gap-2 rounded-md border p-2 text-sm">
          <Checkbox checked={ids.includes(p.id)} onCheckedChange={() => toggle(p.id)} aria-label={`Incluir ${propertyLabel(p)}`} />
          <span className="min-w-0 truncate">{propertyLabel(p)}</span></label>)}</div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setIds(ids.length === properties.length ? [] : properties.map(p => p.id))}>{ids.length === properties.length ? "Limpar seleção" : "Selecionar todos"}</Button>
          <Button size="sm" disabled={!ids.length || !!importing} onClick={() => void importAll()}><RefreshCw className={importing ? "animate-spin" : ""} />{importing ? `Importando ${importing.done}/${importing.total}…` : `Importar reservas do mês (${ids.length})`}</Button>
        </div>
        {importing && <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={importing.done} aria-valuemax={importing.total}><div className="h-full bg-primary transition-all" style={{ width: `${(importing.done / Math.max(1, importing.total)) * 100}%` }} /></div>}
      </section>

      {ids.length > 0 && <>
        <section className="grid gap-3 rounded-lg border p-3">
          <h3 className="text-sm font-semibold">2. Abatimento (reduz o saldo e o Pix)</h3>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
            <Input aria-label="Descrição do abatimento" value={deduction.desc} onChange={e => setDeduction(d => ({ ...d, desc: e.target.value }))} />
            <MoneyCentsInput aria-label="Valor total do abatimento" cents={deduction.total} onCentsChange={c => setDeduction(d => ({ ...d, total: c }))} />
            <Button disabled={saving || !deduction.total} onClick={() => void recordDeduction()}>{saving ? "Registrando…" : "Registrar abatimento"}</Button>
          </div>
          {deduction.total > 0 && <p className="text-xs text-muted-foreground">Divisão: {selected.map((p, i) => `${propertyLabel(p)} ${brl(shares[i] ?? 0)}`).join(" · ")}</p>}
        </section>

        <section className="grid gap-3">
          <h3 className="text-sm font-semibold">3. Ajustes do documento</h3>
          <Input aria-label="Título do relatório" placeholder="Título (padrão: Relatório consolidado de repasse)" value={edits.title ?? ""} onChange={e => setEdits(x => ({ ...x, title: e.target.value }))} />
          {data.isPending ? <p className="text-sm text-muted-foreground">Carregando reservas…</p> : data.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar os imóveis.</p> : data.data?.map(p => {
            const rows = p.reservations.filter(r => r.checkin_date.startsWith(month));
            return <div key={p.id} className="grid gap-2 rounded-lg border p-3">
              <p className="text-sm font-semibold">{p.name} · {p.code}</p>
              {!rows.length && <p className="text-xs text-muted-foreground">Nenhuma reserva neste mês.</p>}
              {rows.map(r => {
                const hidden = edits.hidden?.includes(r.id); const row = result?.sections.find(s => s.property.id === p.id)?.rows.find(x => x.id === r.id);
                return <div key={r.id} className={`grid gap-2 rounded-md bg-muted/40 p-2 text-xs ${hidden ? "opacity-50" : ""}`}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <span className="min-w-0 truncate"><b>{r.guest_name}</b> · {payoutPdfDocument(r)} · {br(r.checkin_date)} a {br(r.checkout_date)}</span>
                    <span className="flex shrink-0 gap-1">
                      {edits.overrides?.[r.id] && <Button size="sm" variant="ghost" onClick={() => clearOverride(r.id)}>Desfazer valores</Button>}
                      <Button size="sm" variant="ghost" onClick={() => toggleHidden(r.id)} aria-label={hidden ? "Mostrar no PDF" : "Esconder do PDF"}>{hidden ? <Eye /> : <EyeOff />}{hidden ? "Mostrar" : "Esconder"}</Button>
                    </span>
                  </div>
                  {!hidden && row && <div className="grid gap-2 sm:grid-cols-3">
                    {(["base", "stayo", "owner"] as const).map(k => <label key={k} className="grid gap-1 text-muted-foreground">{k === "base" ? "Líquido" : k === "stayo" ? `STAYO (${row.pct}%)` : `Proprietário (${100 - row.pct}%)`}
                      <MoneyCentsInput aria-label={`${k} de ${r.guest_name}`} cents={row[k]} onCentsChange={c => setOverride(r.id, k, c)} /></label>)}
                  </div>}
                </div>;
              })}
            </div>;
          })}

          <div className="grid gap-2 rounded-lg border p-3">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center"><p className="text-sm font-semibold">Linhas extras (só no documento)</p>
              <Button size="sm" variant="outline" onClick={() => setEdits(e => ({ ...e, extras: [...(e.extras ?? []), { id: crypto.randomUUID(), label: "", cents: 0 }] }))}><Plus />Adicionar</Button></div>
            {(edits.extras ?? []).map(x => <div key={x.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_120px_160px_auto]">
              <Input aria-label="Descrição da linha extra" placeholder="Descrição" value={x.label} onChange={e => setEdits(s => ({ ...s, extras: (s.extras ?? []).map(y => y.id === x.id ? { ...y, label: e.target.value } : y) }))} />
              <select aria-label="Tipo da linha extra" className="h-9 rounded-md border bg-background px-2 text-sm" value={x.cents < 0 ? "debito" : "credito"} onChange={e => setEdits(s => ({ ...s, extras: (s.extras ?? []).map(y => y.id === x.id ? { ...y, cents: Math.abs(y.cents) * (e.target.value === "debito" ? -1 : 1) } : y) }))}><option value="credito">Crédito (+)</option><option value="debito">Débito (−)</option></select>
              <MoneyCentsInput aria-label="Valor da linha extra" cents={Math.abs(x.cents)} onCentsChange={c => setEdits(s => ({ ...s, extras: (s.extras ?? []).map(y => y.id === x.id ? { ...y, cents: y.cents < 0 ? -c : c } : y) }))} />
              <Button size="icon" variant="ghost" aria-label="Remover linha extra" onClick={() => setEdits(s => ({ ...s, extras: (s.extras ?? []).filter(y => y.id !== x.id) }))}><Trash2 /></Button>
            </div>)}
          </div>
          <Textarea aria-label="Observações finais" placeholder="Observações finais (opcional)" value={edits.notes ?? ""} onChange={e => setEdits(x => ({ ...x, notes: e.target.value }))} />
          <Textarea aria-label="Declarações" placeholder="Declarações (deixe vazio para usar o texto padrão; uma por linha)" value={edits.declarations ?? ""} onChange={e => setEdits(x => ({ ...x, declarations: e.target.value }))} />
        </section>

        {result && <section className="grid gap-1 rounded-lg bg-muted p-3 text-sm">
          <p>Saldo real dos imóveis (usado no Pix): <b>{brl(result.totals.realBalance)}</b></p>
          {result.extrasTotal !== 0 && <p>Linhas extras do documento: <b>{brl(result.extrasTotal)}</b></p>}
          <p>Total no PDF: <b>{brl(result.totals.documentBalance)}</b>{result.partial ? " · preliminar, há pendências" : ""}</p>
        </section>}
      </>}

      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Fechar</Button>
        <Button disabled={!data.data || generating} onClick={() => void generate()}><FileDown />{generating ? "Gerando…" : "Gerar PDF conjunto"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
