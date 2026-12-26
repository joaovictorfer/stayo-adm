import { payoutFee } from "@/lib/payout-statement";
import { propertyLabel } from "@/lib/property-label";
import { useQuery } from "@tanstack/react-query";
import { AlarmClock, AlertTriangle, CheckCircle2 } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import { payoutClosingSummary, payoutDueDate } from "@/lib/payout-closing";
import { formatMoneyText } from "@/lib/money-input";
import { Button } from "@/components/ui/button";

interface Prop {
  id: string;
  code: string;
  nickname?: string | null;
  condominium_name?: string | null;
  unit?: string | null;
}

export function PayoutClosingReminder({
  properties,
  month,
  onOpen,
}: {
  properties: Prop[];
  month: string;
  onOpen: (id: string) => void;
}) {
  const ids = properties.map((p) => p.id);
  const y = Number(month.slice(0, 4)),
    m = Number(month.slice(5, 7));
  const from = `${month}-01`,
    to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const q = useQuery({
    enabled: ids.length > 0,
    queryKey: ["payout", "closing", month, ids],
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) throw new Error("Indisponível");
      const [res, exp, tr, cond] = await Promise.all([
        supabase
          .from("payout_statement_rows")
          .select("*", { count: "exact" })
          .in("implementation_id", ids)
          .gte("checkin_date", from)
          .lte("checkin_date", to),
        supabase
          .from("property_expenses")
          .select("*")
          .in("implementation_id", ids)
          .gte("occurred_on", from)
          .lte("occurred_on", to),
        supabase
          .from("payout_transfers")
          .select("*")
          .in("implementation_id", ids)
          .eq("competence", month),
        supabase
          .from("implementation_contract_conditions")
          .select("implementation_id, administration_fee, payout_mode")
          .in("implementation_id", ids),
      ]);
      for (const r of [res, exp, tr, cond]) if (r.error) throw r.error;
      if (res.count == null || res.data?.length !== res.count)
        throw new Error("Leitura incompleta dos lançamentos de repasse.");
      const fees = Object.fromEntries(
        (cond.data ?? []).map((c) => [c.implementation_id, payoutFee(c.administration_fee)]),
      );
      const modes = Object.fromEntries(
        (cond.data ?? []).map((c) => [c.implementation_id, c.payout_mode]),
      );
      return payoutClosingSummary(
        month,
        ids,
        fees,
        (res.data ?? []) as never,
        (exp.data ?? []) as never,
        (tr.data ?? []) as never,
        modes,
      );
    },
  });
  if (!ids.length || q.isPending) return null;
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível montar o lembrete do fechamento.
      </p>
    );
  const pending = q.data.filter((r) => r.dueDay10);
  const verification = q.data.filter((r) => !r.dueDay10 && r.state !== "ok");
  const due = new Date(`${payoutDueDate(month)}T12:00:00Z`).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    timeZone: "UTC",
  });
  const name = (id: string) => {
    const p = properties.find((x) => x.id === id);
    return p ? propertyLabel(p) : "";
  };
  return (
    <section aria-label="Lembrete do repasse" className="border-y py-4">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <AlarmClock className="size-4 text-primary" /> Repasse até {due}
      </div>
      {pending.length === 0 ? (
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4 text-primary" />{" "}
          {verification.length
            ? "Confira as pendências antes do fechamento."
            : "Nenhum saldo a repassar pela STAYO neste mês."}
        </p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {pending.map((r) => (
            <li key={r.implementationId}>
              <Button
                variant="ghost"
                onClick={() => onOpen(r.implementationId)}
                className="h-auto w-full justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm"
              >
                <span className="min-w-0 truncate font-medium">{name(r.implementationId)}</span>
                {r.reportOnly ? (
                  <span className="text-xs text-muted-foreground">
                    Relatório único · sem saldo STAYO
                  </span>
                ) : r.state === "incompleto" ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-destructive">
                    <AlertTriangle className="size-3.5" /> {r.missing} reserva(s) sem valor
                  </span>
                ) : r.state === "preliminar" ? (
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-1 text-xs text-foreground">
                    <AlertTriangle className="size-3.5" /> {r.preliminary} pendência(s) · conferir
                    antes do repasse
                  </span>
                ) : (
                  <span className="shrink-0 tabular-nums font-semibold">
                    R$ {formatMoneyText(r.balance)}
                  </span>
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {verification.length > 0 && (
        <details className="mt-4 border-t pt-3">
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground">
            Conferência de dados e pagamentos diretos · {verification.length} imóveis
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Estas pendências não representam saldo devido pela STAYO.
          </p>
          <ul className="mt-2 grid gap-1">
            {verification.map((r) => (
              <li key={r.implementationId}>
                <Button
                  variant="ghost"
                  className="h-auto w-full justify-between gap-2 py-2 text-left"
                  onClick={() => onOpen(r.implementationId)}
                >
                  <span className="truncate">{name(r.implementationId)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">Conferir relatório</span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
