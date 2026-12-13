import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { readPropertyHistory, recordPropertyHistory } from "@/lib/api/core-client";
import {
  historyCategories,
  historyStatuses,
  validateHistoryQuantities,
} from "@/lib/property-history";
import type { PropertyHistoryEntry, PropertyHistoryCategory } from "@/types/core";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
function localDate(iso: string) {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(d)
    .replace(" ", "T");
}
export function PropertyHistoryDialog({
  implementationId,
  entry,
  onClose,
  defaultPhase,
}: {
  implementationId: string;
  entry: PropertyHistoryEntry | null;
  onClose: () => void;
  defaultPhase: "implantacao" | "operacao";
}) {
  const read = useServerFn(readPropertyHistory);
  const save = useServerFn(recordPropertyHistory);
  const qc = useQueryClient();
  const [editing, setEditing] = useState(!entry);
  const [correction, setCorrection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const q = useQuery({
    queryKey: ["property-history-case", entry?.caseId],
    enabled: Boolean(entry?.caseId),
    queryFn: () =>
      read({
        data: {
          implementationId,
          caseId: entry?.caseId ?? undefined,
          offset: 0,
          filters: {
            search: "",
            phase: "",
            category: "",
            status: "",
            from: "",
            to: "",
            ascending: false,
          },
        },
      }),
  });
  const latest = q.data?.entries[0] ?? entry;
  const [form, setForm] = useState({
    title: entry?.title ?? "",
    category: entry?.category ?? "ocorrencia",
    phase: entry?.phase ?? defaultPhase,
    status: entry?.status === "registrado" ? "aberta" : (entry?.status ?? "aberta"),
    date: localDate(entry?.occurredAt ?? new Date().toISOString()),
    dateOnly: entry?.dateOnly ?? false,
    description: entry?.description ?? "",
    responsible: entry?.responsible ?? "",
    room: entry?.room ?? "",
    supplier: entry?.supplier ?? "",
    expected: String(entry?.expectedQty ?? ""),
    received: String(entry?.receivedQty ?? ""),
    checked: String(entry?.checkedQty ?? ""),
    expectedDate: entry?.expectedDate ?? "",
    amount: formatMoneyText(entry?.amountCents),
    reason: "",
  });
  const patch = (key: keyof typeof form, value: string | boolean) =>
    setForm((f) => ({ ...f, [key]: value }));
  function startEdit(isCorrection: boolean) {
    if (!latest) return;
    setForm({
      title: latest.title,
      category: latest.category,
      phase: latest.phase,
      status: latest.status,
      date: localDate(new Date().toISOString()),
      dateOnly: false,
      description: "",
      responsible: latest.responsible,
      room: latest.room,
      supplier: latest.supplier,
      expected: String(latest.expectedQty ?? ""),
      received: String(latest.receivedQty ?? ""),
      checked: String(latest.checkedQty ?? ""),
      expectedDate: latest.expectedDate ?? "",
      amount: formatMoneyText(latest.amountCents),
      reason: "",
    });
    setCorrection(isCorrection);
    setRequestId(crypto.randomUUID());
    setEditing(true);
  }
  async function submit() {
    const qty = (s: string) => (s === "" ? null : Number(s));
    const expected = qty(form.expected),
      received = qty(form.received),
      checked = qty(form.checked);
    const error = validateHistoryQuantities(
      form.category,
      form.status,
      expected,
      received,
      checked,
    );
    if (error) {
      toast.error(error);
      return;
    }
    if (correction && !form.reason.trim()) {
      toast.error("Informe o motivo da retificação.");
      return;
    }
    if (form.amount && parseMoneyText(form.amount) === null) {
      toast.error("Valor inválido.");
      return;
    }
    setBusy(true);
    try {
      await save({
        data: {
          implementation_id: implementationId,
          case_id: entry?.caseId ?? null,
          revision: latest?.revision ?? 0,
          request_id: requestId,
          title: form.title,
          category: form.category as PropertyHistoryCategory,
          phase: form.phase,
          status: form.status as "aberta",
          occurred_at: new Date(`${form.date.slice(0, 16)}:00-03:00`).toISOString(),
          date_only: form.dateOnly,
          description: form.description,
          responsible: form.responsible,
          room: form.room,
          supplier: form.supplier,
          expected_qty: expected,
          received_qty: received,
          checked_qty: checked,
          expected_date: form.expectedDate || null,
          amount_cents: parseMoneyText(form.amount),
          is_correction: correction,
          correction_reason: form.reason,
        },
      });
      await qc.invalidateQueries({ queryKey: ["property-history"] });
      await qc.invalidateQueries({ queryKey: ["property-history-case"] });
      toast.success("Acontecimento registrado");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
  const field = (label: string, key: keyof typeof form, type = "text") => (
    <label className="grid gap-1 text-xs font-medium">
      {label}
      <Input
        aria-label={label}
        type={type}
        value={String(form[key])}
        onChange={(e) => patch(key, e.target.value)}
      />
    </label>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && (!editing || confirm("Descartar as alterações não salvas?")))
          onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-24px)] max-w-2xl overflow-y-auto rounded-lg">
        <DialogTitle>
          {editing
            ? entry
              ? correction
                ? "Retificar registro"
                : "Atualizar acontecimento"
              : "Registrar acontecimento"
            : entry?.title}
        </DialogTitle>
        <DialogDescription>
          {editing ? "Registro administrativo do imóvel" : "Acompanhamento do acontecimento"}
        </DialogDescription>
        {editing ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {entry ? (
              <p className="text-sm font-semibold">{form.title}</p>
            ) : (
              field("Título", "title")
            )}
            {!entry && (
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-xs">
                  Categoria
                  <select
                    aria-label="Categoria"
                    className={selectClass}
                    value={form.category}
                    onChange={(e) => patch("category", e.target.value)}
                  >
                    {Object.entries(historyCategories)
                      .filter(([k]) => k !== "reserva")
                      .map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs">
                  Fase
                  <select
                    className={selectClass}
                    value={form.phase}
                    onChange={(e) => patch("phase", e.target.value)}
                  >
                    <option value="implantacao">Implantação</option>
                    <option value="operacao">Operação</option>
                  </select>
                </label>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {field("Data e horário", "date", "datetime-local")}
              <label className="grid gap-1 text-xs">
                Situação
                <select
                  aria-label="Situação"
                  className={selectClass}
                  value={form.status}
                  onChange={(e) => patch("status", e.target.value)}
                >
                  {Object.entries(historyStatuses)
                    .filter(([k]) => k !== "registrado")
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={form.dateOnly}
                onChange={(e) => patch("dateOnly", e.target.checked)}
              />
              Horário não conhecido
            </label>
            <label className="grid gap-1 text-xs">
              Descrição / motivo
              <Textarea
                value={form.description}
                onChange={(e) => patch("description", e.target.value)}
                maxLength={4000}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              {field("Responsável", "responsible")}
              {field("Ambiente", "room")}
              {field("Fornecedor / prestador", "supplier")}
              <label className="grid gap-1 text-xs">
                Valor
                <MoneyInput
                  aria-label="Valor"
                  value={form.amount}
                  onValueChange={(s) => patch("amount", s)}
                />
              </label>
            </div>
            {form.category === "compra" && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  {field("Qtd. prevista", "expected", "number")}
                  {field("Qtd. recebida", "received", "number")}
                  {field("Qtd. conferida", "checked", "number")}
                </div>
                {field("Previsão de entrega", "expectedDate", "date")}
              </>
            )}
            {correction && field("Motivo da retificação", "reason")}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (confirm("Descartar as alterações não salvas?")) {
                    if (entry) setEditing(false);
                    else onClose();
                  }
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={busy || !form.title.trim() || !form.date}>
                {busy ? "Salvando…" : "Salvar registro"}
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-4">
            {entry?.caseId && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={q.isLoading || q.isError} onClick={() => startEdit(false)}>
                  Adicionar atualização
                </Button>
                <Button
                  disabled={q.isLoading || q.isError}
                  variant="outline"
                  onClick={() => startEdit(true)}
                >
                  Retificar
                </Button>
              </div>
            )}
            {q.isError && (
              <p className="text-destructive">Não foi possível carregar as atualizações.</p>
            )}
            {(q.data?.entries ?? (entry ? [entry] : [])).map((e) => (
              <article className="border-b pb-4 last:border-0" key={e.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">
                    {historyStatuses[e.status as keyof typeof historyStatuses] ?? e.status}
                  </strong>
                  <span className="text-xs text-muted-foreground">
                    {new Date(e.occurredAt).toLocaleString("pt-BR", {
                      timeZone: "America/Sao_Paulo",
                      dateStyle: "short",
                      ...(e.dateOnly ? {} : { timeStyle: "short" }),
                    })}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{e.description}</p>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  {[
                    ["Responsável", e.responsible],
                    ["Ambiente", e.room],
                    ["Fornecedor", e.supplier],
                    [
                      "Valor",
                      e.amountCents === null
                        ? ""
                        : (e.amountCents / 100).toLocaleString("pt-BR", {
                            style: "currency",
                            currency: "BRL",
                          }),
                    ],
                    ["Previsto", e.expectedQty],
                    ["Recebido", e.receivedQty],
                    ["Conferido", e.checkedQty],
                    ["Previsão", e.expectedDate],
                  ]
                    .filter(([, v]) => v !== "" && v !== null)
                    .map(([k, v]) => (
                      <div key={k}>
                        <dt className="text-muted-foreground">{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                </dl>
                {e.correctionReason && (
                  <p className="mt-2 text-sm">Retificação: {e.correctionReason}</p>
                )}
                <p className="mt-3 text-xs text-muted-foreground">
                  {e.actor} · Registrado em{" "}
                  {new Date(e.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                </p>
                {e.reservationMonth && (
                  <a
                    className="mt-2 inline-block text-sm text-primary underline"
                    href={`/financeiro/repasses?imovel=${implementationId}&mes=${e.reservationMonth}`}
                  >
                    Abrir relatório de reservas
                  </a>
                )}
              </article>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
