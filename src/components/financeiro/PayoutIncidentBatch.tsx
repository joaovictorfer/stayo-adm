import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { incidentBatchSchema, incidentTotals, type IncidentInput } from "@/lib/payout-incidents";
import { getIncidentPreview, importIncidentDrafts } from "@/lib/payout-incident-import.functions";
import { formatMoneyText } from "@/lib/money-input";
import type { PropertyAudit } from "@/lib/payout-audit";

type Results = Awaited<ReturnType<typeof getIncidentPreview>>;
type Totals = ReturnType<typeof incidentTotals>;
const money = (n: number) => "R$ " + formatMoneyText(n);
function Figures({ t }: { t: Totals }) {
  return (
    <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
      {(
        [
          ["Lançado", t.posted],
          ["Previsto", t.scheduled],
          ["Pedidos com valor", t.requested],
          ["Assistência em análise", t.review],
        ] as const
      ).map(([label, n]) => (
        <div key={label} className="grid gap-1 rounded-lg bg-muted p-3">
          {label}
          <strong className="text-sm">{money(n)}</strong>
        </div>
      ))}
      <p className="col-span-full">
        Redução simulada nas reservas sem realocação · Proprietários {money(t.ownerLoss)} · Stayo{" "}
        {money(t.stayoLoss)}. Apoio suspenso {money(t.suspended)}. Pedidos e apoio ficam fora da
        simulação.
      </p>
    </div>
  );
}

export function PayoutIncidentBatch({
  audit,
  onBusy,
  openMonth,
  disabled,
}: {
  audit: PropertyAudit[] | undefined;
  onBusy: (value: boolean) => void;
  openMonth: (id: string, month: string) => void;
  disabled: boolean;
}) {
  const qc = useQueryClient();
  const preview = useServerFn(getIncidentPreview);
  const save = useServerFn(importIncidentDrafts);
  const [rows, setRows] = useState<IncidentInput[]>([]);
  const [results, show] = useState<Results>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const totals = incidentTotals([]);
  for (const a of audit ?? []) {
    const counts = a.documentStatus?.incidents;
    if (counts)
      for (const key of Object.keys(totals) as (keyof Totals)[]) totals[key] += counts[key];
  }
  const ready = results.filter((r) => r.status === "ready");
  const run = async (file?: File) => {
    if (disabled || busy) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if (file) {
        setRows([]);
        show([]);
        setDone(false);
        if (file.size > 250000) throw Error();
        const batch = incidentBatchSchema.parse(JSON.parse(await file.text()));
        const checked = await preview({ data: batch });
        setRows(batch.rows);
        show(checked);
      } else {
        const expected = ready.map(({ implementationId, month, revision, basis }) => ({
          implementationId,
          month,
          revision,
          basis,
        }));
        setDone(true);
        show(await save({ data: { batch: { version: 1, rows }, expected } }));
      }
    } catch {
      setError(
        file
          ? "Não foi possível conferir o arquivo. Verifique o formato, as reservas e seu acesso."
          : "Resultado não confirmado. Consulte os rascunhos e refaça a prévia antes de repetir.",
      );
    } finally {
      if (!file) {
        void qc.invalidateQueries({ queryKey: ["payout", "closing"] });
        void qc.invalidateQueries({ queryKey: ["payout-document"] });
      }
      setBusy(false);
      onBusy(false);
    }
  };
  return (
    <details className="min-w-0 rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        Ocorrências e reembolsos{" "}
        {totals.count ? "· " + totals.count + " no mês" : "· Importar rascunhos"}
      </summary>
      <div className="mt-3 grid min-w-0 gap-3">
        {!!totals.count && (
          <>
            <strong>Salvos no mês selecionado</strong>
            <Figures t={totals} />
          </>
        )}
        <p className="text-xs text-muted-foreground">
          Para uma reserva, abra o imóvel e escolha a conferência mensal. Para várias, confira o
          arquivo privado antes de gravar. Cada reserva vai para o mês de entrada.
        </p>
        <label className="grid min-w-0 gap-1 text-xs font-medium">
          Conferir arquivo de ocorrências (.json)
          <Input
            type="file"
            accept=".json,application/json"
            disabled={busy || disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void run(file);
            }}
          />
        </label>
        {busy && <p role="status">{done ? "Gravando rascunhos…" : "Conferindo reservas…"}</p>}
        {error && (
          <p role="alert" className="pa-warning">
            {error}
          </p>
        )}
        {!!results.length && !busy && !error && (
          <>
            <strong>
              {done ? "Resultado" : "Prévia"} · Arquivo completo · {rows.length}{" "}
              {rows.length === 1 ? "reserva" : "reservas"}
            </strong>
            <Figures t={incidentTotals(rows)} />
            <ul className="grid max-h-72 gap-2 overflow-y-auto text-xs">
              {results.map((group) => (
                <li
                  key={group.implementationId + group.month}
                  className="flex flex-wrap items-center justify-between gap-2 border-b pb-2"
                >
                  <div>
                    <b>
                      {group.property} · {group.month.split("-").reverse().join("/")}
                    </b>
                    <p>{group.codes.join(" · ")}</p>
                    <p
                      className={
                        ["error", "blocked"].includes(group.status)
                          ? "text-amber-800 dark:text-amber-200"
                          : ""
                      }
                    >
                      {group.message}
                    </p>
                  </div>
                  {["saved", "exists"].includes(group.status) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openMonth(group.implementationId, group.month)}
                    >
                      Abrir mês
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {done ? (
              <p role="status">
                Rascunhos salvos nesta importação ·{" "}
                {results.filter((r) => r.status === "saved").length} de {results.length} grupos.
                Confira o resultado de cada imóvel acima.
              </p>
            ) : (
              !!ready.length && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" disabled={disabled} onClick={() => void run()}>
                    Salvar {ready.length} {ready.length === 1 ? "rascunho" : "rascunhos"}
                  </Button>
                  <span className="text-xs">
                    Só os grupos disponíveis. Sem cobrança, envio ou baixa.
                  </span>
                </div>
              )
            )}
          </>
        )}
      </div>
    </details>
  );
}
