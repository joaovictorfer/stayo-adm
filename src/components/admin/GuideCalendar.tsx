import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { Panel } from "@/components/data/ListStates";
import { Button } from "@/components/ui/button";
import { MonthPicker } from "@/components/ui/month-picker";
import { formatBrasiliaDateTime, formatCalendarDate, localISODate } from "@/lib/local-date";
import {
  consultGuideCalendar,
  type AdminCalendarResult,
} from "@/lib/portal-direct/admin-calendar.functions";

export function GuideCalendar({
  implementationId,
  expectedPropertyId,
}: {
  implementationId: string;
  expectedPropertyId: string;
}) {
  const [month, setMonth] = useState(() => localISODate().slice(0, 7));
  const [result, setResult] = useState<AdminCalendarResult | null>(null);
  const [pending, setPending] = useState(false);

  async function consult() {
    setPending(true);
    setResult(null);
    try {
      setResult(
        await consultGuideCalendar({ data: { implementationId, expectedPropertyId, month } }),
      );
    } catch {
      setResult({ status: "unavailable" });
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <MonthPicker
          value={month}
          aria-label="Mês do calendário do Guia"
          className="w-full sm:w-56"
          required
          disabled={pending}
          onValueChange={(next) => {
            setMonth(next);
            setResult(null);
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={() => void consult()}
        >
          <CalendarDays aria-hidden />
          {pending
            ? "Consultando o Guia…"
            : result?.status === "unavailable"
              ? "Tentar novamente"
              : "Consultar calendário do Guia"}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={pending}>
        {result?.status === "ready" && (
          <>
            <div className="space-y-1 px-4 pb-3 text-sm">
              <p>
                <strong>Guia Stayo · {result.code}</strong> · Consulta em{" "}
                {formatBrasiliaDateTime(result.checkedAt)}
              </p>
              <p className="text-muted-foreground">
                Leitura parcial. Cada período termina na manhã da última data. Noites sem registro
                continuam em confirmação.
              </p>
            </div>
            {result.periods.length === 0 ? (
              <p className="px-4 pb-4 text-sm">
                O Guia não retornou reservas ou bloqueios para este mês.
              </p>
            ) : (
              <ul className="divide-y border-t">
                {result.periods.map(({ from, until, state, origin }) => (
                  <li
                    key={from}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-sm"
                  >
                    <span className="tabular-nums">
                      {formatCalendarDate(from)} → {formatCalendarDate(until)}
                    </span>
                    <span className="font-medium">
                      {state === "occupied"
                        ? `Ocupado · ${origin ?? "Origem em confirmação"}`
                        : state === "blocked"
                          ? "Bloqueado"
                          : "Em confirmação"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {result && result.status !== "ready" && (
          <p className="px-4 pb-4 text-sm" role="alert">
            {result.status === "review"
              ? "Vínculo em revisão. Confira o imóvel e a classificação operacional da ficha."
              : result.status === "denied"
                ? "Não foi possível confirmar sua permissão para consultar este imóvel."
                : "Não foi possível consultar o Guia agora. Confira o mês e tente novamente."}
          </p>
        )}
      </div>
    </Panel>
  );
}
