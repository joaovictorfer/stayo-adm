interface Props {
  period: "mes" | "ano";
  month: string;
  year: number;
  years: number[];
  disabled?: boolean;
  onMonth: (month: string) => void;
  onYearTotal: (year: number) => void;
}
const months = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

/** A competência usa a data de entrada. A visão anual conserva o ano selecionado. */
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
  const select = (y: number, m: string) => (m === "ano" ? onYearTotal(y) : onMonth(y + "-" + m));
  const value = period === "ano" ? "ano" : month.slice(5, 7);
  return (
    <div className="pr-period">
      <label>
        Mês de entrada
        <select value={value} disabled={disabled} onChange={(e) => select(year, e.target.value)}>
          {months.map((m, i) => (
            <option key={m} value={String(i + 1).padStart(2, "0")}>
              {m}
            </option>
          ))}
          <option value="ano">Ano inteiro</option>
        </select>
      </label>
      <label>
        Ano
        <select
          disabled={disabled}
          value={year}
          onChange={(e) => select(Number(e.target.value), value)}
        >
          {options.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
