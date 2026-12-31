import { Check, AlertTriangle, Loader2, RefreshCw, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PeriodResult } from "@/lib/stayo-central/sync-periods";

const label = (m: string) =>
  new Date(`${m}-01T12:00:00Z`)
    .toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" })
    .replace(".", "");
const long = (m: string) =>
  new Date(`${m}-01T12:00:00Z`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export function PayoutSyncProgress({
  results,
  months,
  syncing,
  onRetry,
}: {
  results: PeriodResult[];
  months: string[];
  syncing: boolean;
  onRetry: () => void;
}) {
  const list = months.length ? months : results.map((r) => r.month);
  const byMonth = new Map(results.map((r) => [r.month, r]));
  const finished = results.filter((r) => r.status !== "running").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const pct = list.length ? Math.round((finished / list.length) * 100) : 0;
  const current = results.find((r) => r.status === "running");
  const issues = results.flatMap((r) => (r.issues ?? []).map((i) => ({ month: r.month, text: i })));
  const title = syncing
    ? current
      ? `Consultando ${long(current.month)}`
      : "Preparando consulta"
    : failed
      ? `${failed} mês(es) com falha · os demais foram atualizados`
      : issues.length
        ? "Há pendências para conferir"
        : "Atualização concluída";
  return (
    <section
      className="my-4 rounded-lg border bg-card p-4 shadow-sm animate-in fade-in slide-in-from-top-2 duration-300"
      aria-label="Andamento da atualização"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p role="status" className="flex items-center gap-2 text-sm font-semibold">
            {syncing ? (
              <Loader2 size={16} className="animate-spin text-primary" />
            ) : failed || issues.length ? (
              <AlertTriangle size={16} className="text-destructive" />
            ) : (
              <Check size={16} className="text-primary" />
            )}
            {title}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {finished} de {list.length} {list.length === 1 ? "mês" : "meses"} · {pct}%
          </p>
        </div>
        {!syncing && failed > 0 && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw />
            Repetir meses com falha
          </Button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label="Progresso da atualização"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="relative mt-3 h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${failed && !syncing ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${Math.max(pct, syncing ? 4 : 0)}%` }}
        />
        {syncing && (
          <div className="absolute inset-0 animate-pulse bg-primary/10 motion-reduce:animate-none" />
        )}
      </div>
      {list.length > 1 && (
        <ol className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-12">
          {list.map((m) => {
            const r = byMonth.get(m);
            const st = r?.status === "done" && r.issues?.length ? "review" : r?.status;
            return (
              <li
                key={m}
                title={r ? `${long(m)} · ${r.detail}` : `${long(m)} · aguardando`}
                className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-md border text-[11px] font-semibold capitalize transition-all duration-300 motion-reduce:transition-none ${st === "done" ? "border-primary/30 bg-primary/10 text-primary" : st === "failed" || st === "review" ? "border-destructive/40 bg-destructive/10 text-destructive" : st === "running" ? "scale-105 border-primary bg-card text-primary shadow-md" : "bg-muted/50 text-muted-foreground"}`}
              >
                {st === "done" ? (
                  <Check size={14} className="animate-in zoom-in duration-300" />
                ) : st === "failed" || st === "review" ? (
                  <AlertTriangle size={14} />
                ) : st === "running" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <span className="size-1.5 rounded-full bg-muted-foreground/40" />
                )}
                {label(m)}
              </li>
            );
          })}
        </ol>
      )}
      {list.length === 1 && results[0] && results[0].status !== "running" && (
        <p className="mt-3 text-xs text-muted-foreground">{results[0].detail}</p>
      )}
      {!syncing && list.length > 1 && (
        <ul className="mt-3 grid gap-1 text-xs text-muted-foreground">
          {results
            .filter((r) => r.status === "failed")
            .map((r) => (
              <li key={r.month}>
                <b className="capitalize text-destructive">{long(r.month)}:</b> {r.detail}
              </li>
            ))}
        </ul>
      )}
      {issues.length > 0 && (
        <details
          open={!syncing}
          className="group mt-3 rounded-md border bg-muted/40 px-3 py-2 text-xs"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold">
            {issues.length} alerta(s) de conciliação para revisar
            <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
          </summary>
          <ul className="mt-2 grid max-h-56 gap-1 overflow-auto text-muted-foreground">
            {issues.map((i, n) => (
              <li key={n}>
                <span className="capitalize">{label(i.month)}</span> · {i.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
