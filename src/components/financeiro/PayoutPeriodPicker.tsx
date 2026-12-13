import { CalendarRange } from "lucide-react";

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

interface Props {
  period: "mes" | "ano";
  month: string;
  year: number;
  years: number[];
  disabled?: boolean;
  onMonth: (month: string) => void;
  onYearTotal: (year: number) => void;
}

/** Seleção única: meses do ano escolhido ou o acumulado do ano. */
export function PayoutPeriodPicker({
  period,
  month,
  year,
  years,
  disabled,
  onMonth,
  onYearTotal,
}: Props) {
  const options = years.includes(year) ? years : [...years, year].sort((a, b) => b - a);
  const changeYear = (y: number) =>
    period === "ano" ? onYearTotal(y) : onMonth(`${y}-${month.slice(5, 7)}`);
  const base =
    "h-9 rounded-md border text-sm font-semibold transition-all duration-200 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
  const on = "border-primary bg-primary text-primary-foreground shadow-sm scale-[1.03]";
  const off = "bg-card text-foreground hover:border-primary/40 hover:bg-muted active:scale-95";
  return (
    <div
      className="grid gap-2 text-xs font-semibold text-muted-foreground"
      style={{ gridColumn: "1 / -1" }}
    >
      <div className="flex items-center justify-between gap-3">
        <span>Período de apuração</span>
        <select
          disabled={disabled}
          aria-label="Ano"
          className="h-9 rounded-md border bg-card px-3 text-sm font-semibold text-foreground"
          value={year}
          onChange={(e) => changeYear(Number(e.target.value))}
        >
          {options.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>
      <div
        role="group"
        aria-label={`Meses de ${year}`}
        className="grid grid-cols-4 gap-1.5 sm:grid-cols-[repeat(12,minmax(0,1fr))_auto]"
      >
        {MONTHS.map((label, i) => {
          const value = `${year}-${String(i + 1).padStart(2, "0")}`;
          const active = period === "mes" && month === value;
          return (
            <button
              key={value}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onMonth(value)}
              className={`${base} ${active ? on : off}`}
            >
              {label}
            </button>
          );
        })}
        <button
          type="button"
          disabled={disabled}
          aria-pressed={period === "ano"}
          onClick={() => onYearTotal(year)}
          className={`${base} col-span-4 inline-flex items-center justify-center gap-1.5 px-3 sm:col-span-1 ${period === "ano" ? on : off}`}
        >
          <CalendarRange size={15} />
          Acumulado do ano
        </button>
      </div>
    </div>
  );
}
