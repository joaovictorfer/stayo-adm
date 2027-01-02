import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCalendarDate, localISODate } from "@/lib/local-date";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import type { MonthSource } from "@/lib/payout-month-document";
import {
  buildIncident,
  incidentKinds,
  incidentCauses,
  incidentFigures,
  incidentMatches,
  incidentSchema,
  reviewIssue,
  type Incident,
} from "@/lib/payout-incidents";

const brl = (n: number) => "R$ " + formatMoneyText(n);
const label = "grid min-w-0 gap-1 text-xs font-medium";
const select = "h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const fields = "grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3";
type Unit = { id: string; label: string };

export function PayoutIncidents({
  source,
  rows,
  stored,
  onChange,
  frozen,
  units,
  valid,
}: {
  source: MonthSource;
  rows: Incident[];
  stored: Incident[];
  onChange: (next: Incident[]) => void;
  frozen: boolean;
  units: Unit[];
  valid: boolean;
}) {
  const [chosen, choose] = useState("");
  const [printing, setPrinting] = useState(false);
  const options = source.rows.filter(
    (r) =>
      r.code &&
      !r.item &&
      !rows.some((x) => x.rowId === r.id || x.code === r.code) &&
      source.rows.filter((other) => !other.item && other.code === r.code).length === 1,
  );
  const selected = options.find((r) => r.id === chosen) ?? options[0];
  const add = () => {
    if (!selected) return;
    const r = selected;
    onChange([
      ...rows,
      buildIncident(
        {
          implementationId: source.implementationId,
          code: r.code,
          arrival: r.arrival,
          departure: r.departure,
          date: localISODate(),
          kind: "refund",
          cause: "other",
          net: Math.max(0, r.gross - (r.netted ? 0 : r.platform)),
          services: r.cleaning,
          pct: r.pct ?? source.fee ?? -1,
          posted: null,
          requested: null,
          scheduled: null,
          batch: null,
          breakfasts: 0,
          lunches: 0,
          lights: 0,
          estimate: 0,
          suspended: 0,
          destinationId: null,
          movedOn: null,
        },
        r.id,
      ),
    ]);
  };
  const print = async () => {
    setPrinting(true);
    try {
      const { downloadIncidentReport } = await import("@/lib/pdf/payout-incidents");
      await downloadIncidentReport(source, rows);
    } catch {
      toast.error("Confira os valores e o vínculo das reservas antes de baixar o informe.");
    } finally {
      setPrinting(false);
    }
  };
  if (!rows.length && (frozen || !options.length)) return null;
  return (
    <details
      className="min-w-0 rounded-lg border border-emerald-800/25 p-3"
      open={rows.length > 0 || undefined}
    >
      <summary className="cursor-pointer font-semibold">
        Ocorrências da reserva {rows.length ? "· " + rows.length : ""}
      </summary>
      <div className="mt-3 grid min-w-0 gap-3">
        <p className="text-xs text-muted-foreground">
          Reembolsos, assistência e realocação. Os valores ficam na conferência privada. O saldo
          mensal usa os lançamentos de origem, sem novo desconto.
        </p>
        {!frozen && !!selected && (
          <div className="flex flex-wrap items-end gap-2">
            <label className={label}>
              Reserva do mês
              <select
                className={select}
                value={selected.id}
                onChange={(e) => choose(e.target.value)}
              >
                {options.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} · {formatCalendarDate(r.arrival)}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="outline" size="sm" type="button" onClick={add}>
              Adicionar ocorrência
            </Button>
          </div>
        )}
        {rows.map((r, i) => (
          <CaseEditor
            key={r.rowId}
            {...{ source, r, units, frozen }}
            saved={stored.find((x) => x.rowId === r.rowId)}
            remove={() => onChange(rows.filter((x) => x.rowId !== r.rowId))}
            change={(item) => onChange(rows.map((old, n) => (i === n ? item : old)))}
          />
        ))}
        {!!rows.length && (
          <div>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={printing || !valid || rows.some((r) => !incidentMatches(r, source))}
              onClick={() => void print()}
            >
              {printing ? "Gerando…" : "Baixar informe preliminar"}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}

function CaseEditor({
  saved,
  remove,
  source,
  r,
  change,
  frozen,
  units,
}: {
  source: MonthSource;
  saved: Incident | undefined;
  remove: () => void;
  r: Incident;
  change: (item: Incident) => void;
  frozen: boolean;
  units: Unit[];
}) {
  const f = incidentFigures(r);
  const issue = reviewIssue(r);
  const [text, setText] = useState<Record<string, string>>({});
  const patch = (p: Partial<Incident>) => change({ ...r, evidence: false, resolved: false, ...p });
  const money = (
    key:
      | "net"
      | "services"
      | "requested"
      | "posted"
      | "scheduled"
      | "batch"
      | "estimate"
      | "suspended"
      | "paid"
      | "recovered"
      | "authorized"
      | "received"
      | "entitlement"
      | "limit"
      | "destinationShare"
      | "destinationReceived",
    title: string,
  ) => {
    const value = r[key];
    return (
      <label className={label}>
        {title}
        <Input
          inputMode="decimal"
          autoComplete="off"
          placeholder="A confirmar"
          aria-invalid={value !== null && value < 0}
          value={text[key] ?? formatMoneyText(value)}
          onChange={(e) => {
            const raw = e.target.value;
            if (!/^[\d.,]{0,16}$/.test(raw)) return;
            setText({ ...text, [key]: raw });
            const nullable = !["net", "services", "estimate", "suspended"].includes(key);
            const amount = raw === "" && nullable ? null : (parseMoneyText(raw) ?? -1);
            patch({ [key]: amount, ...(key === "authorized" ? { expenseId: null } : {}) });
          }}
          onBlur={() => {
            if (value === null || value >= 0) setText({ ...text, [key]: formatMoneyText(value) });
          }}
        />
      </label>
    );
  };
  const qty = (key: "breakfasts" | "lunches" | "lights", title: string) => (
    <label className={label}>
      {title}
      <Input
        type="number"
        min={0}
        max={10000}
        value={r[key]}
        onChange={(e) => patch({ [key]: Number(e.target.value) })}
      />
    </label>
  );
  const matches = incidentMatches(r, source);
  return (
    <details
      className="min-w-0 rounded-lg border bg-background p-3"
      open={!r.resolved || undefined}
    >
      <summary className="cursor-pointer text-sm">
        <strong>{r.code}</strong> · {incidentKinds[r.kind]} ·{" "}
        {r.resolved ? "Conferida" : "Pendente"}
      </summary>
      {!matches && (
        <p className="pa-warning">
          A reserva mudou ou saiu do mês. Confira o vínculo na origem. O histórico está preservado.
        </p>
      )}
      <fieldset disabled={frozen || !matches} className="mt-3 grid min-w-0 gap-3">
        <div className={fields}>
          <label className={label}>
            Situação
            <select
              className={select}
              disabled={!!saved?.destinationId}
              value={r.kind}
              onChange={(e) =>
                patch({
                  kind: e.target.value as Incident["kind"],
                  destinationId: null,
                  movedOn: null,
                  limit: null,
                  destinationReceived: null,
                  destinationShare: null,
                })
              }
            >
              {Object.entries(incidentKinds).map(([key, value]) => (
                <option value={key} key={key}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Data da ocorrência
            <Input type="date" value={r.date} onChange={(e) => patch({ date: e.target.value })} />
          </label>
          <label className={label}>
            Motivo
            <select
              className={select}
              value={r.cause ?? "other"}
              onChange={(e) => patch({ cause: e.target.value as keyof typeof incidentCauses })}
            >
              {Object.entries(incidentCauses).map(([key, title]) => (
                <option value={key} key={key}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          {money("requested", "Valor solicitado")}
          {money("posted", "Lançado pelo canal")}
          {money("scheduled", "Previsto pelo canal")}
          {money("batch", "Cota no lote do canal")}
        </div>
        <p className="text-xs text-muted-foreground">
          Quando um débito ocorrer, retire a mesma parcela da previsão. A cota no lote exige
          confirmação bancária.
        </p>
        <details className="min-w-0" open={r.pct < 0 || undefined}>
          <summary className="cursor-pointer text-xs font-medium">
            Base original · {brl(r.net)} · {r.pct < 0 ? "Informar taxa" : r.pct + "%"}
          </summary>
          <div className={fields + " mt-2"}>
            {money("net", "Líquido antes dos serviços")}
            {money("services", "Limpeza e enxoval incluídos")}
            <label className={label}>
              Administração (%)
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={r.pct < 0 ? "" : r.pct}
                onChange={(e) => patch({ pct: e.target.value ? Number(e.target.value) : -1 })}
              />
            </label>
          </div>
        </details>
        {r.kind !== "move" &&
          !!(r.posted || r.scheduled) &&
          incidentSchema.safeParse(r).success && (
            <div className="grid gap-1 rounded-md bg-muted p-3 text-xs sm:grid-cols-2">
              <span>
                Redução simulada do proprietário <b>{brl(f.ownerLoss)}</b>
              </span>
              <span>
                Redução simulada da Stayo <b>{brl(f.stayoLoss)}</b>
              </span>
            </div>
          )}
        {r.kind === "move" && (
          <>
            <p className="text-xs font-medium">
              Receita única na origem. Confira o calendário e os extratos de ambos os titulares.
            </p>
            <div className={fields}>
              <label className={label}>
                Destino
                <select
                  className={select}
                  disabled={!!saved?.destinationId}
                  value={r.destinationId ?? ""}
                  onChange={(e) => patch({ destinationId: e.target.value || null })}
                >
                  <option value="">Selecionar imóvel</option>
                  {units
                    .filter((u) => u.id !== source.implementationId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                </select>
              </label>
              <label className={label}>
                Data da mudança
                <Input
                  type="date"
                  min={r.arrival}
                  max={r.departure}
                  value={r.movedOn ?? ""}
                  onChange={(e) => patch({ movedOn: e.target.value || null })}
                />
              </label>
              {money("limit", "Limite para os dois titulares")}
              {money("destinationShare", "Direito do destino")}
              {money("destinationReceived", "Recebido no destino")}
              {f.balance !== null && (
                <p>Saldo do destino {brl(r.destinationShare! - r.destinationReceived!)}</p>
              )}
            </div>
          </>
        )}
        <details className="min-w-0">
          <summary className="cursor-pointer font-medium">
            Assistência · {brl(f.review)} em análise{" "}
            {r.suspended ? " · " + brl(r.suspended) + " suspensos" : ""}
          </summary>
          <div className={fields + " mt-2"}>
            {qty("breakfasts", "Cafés")}
            {qty("lunches", "Almoços")}
            {qty("lights", "Cotas de lanternas")}
            {money("estimate", "Referência total")}
            {money("suspended", "Parte suspensa")}
          </div>
        </details>
        <details className="min-w-0">
          <summary className="cursor-pointer font-medium">
            Acerto do titular {f.balance !== null ? "· " + brl(f.balance) : "· a conferir"}
          </summary>
          {!source.owner && (
            <p className="pa-warning">Vincule o proprietário antes de validar o acerto.</p>
          )}
          <fieldset disabled={!source.owner} className="grid min-w-0">
            <div className={fields + " my-3"}>
              {money("paid", "Assistência paga")}
              {money("recovered", "Créditos recuperados")}
              {money("authorized", "Custo autorizado")}
              {!!r.authorized && (
                <label className={label}>
                  Despesa do proprietário
                  <select
                    className={select}
                    value={r.expenseId ?? ""}
                    onChange={(e) => patch({ expenseId: e.target.value || null })}
                  >
                    <option value="">Vincular despesa existente</option>
                    {source.expenses
                      .filter((e) => e.charged_to_owner && e.amount_cents === r.authorized)
                      .map((e, i) => (
                        <option value={e.id} key={e.id}>
                          #{i + 1} · {formatCalendarDate(e.occurred_on)} · {brl(e.amount_cents)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {money("entitlement", "Direito antes dos custos")}
              {money("received", "Recebido líquido pelo titular")}
            </div>
            <div className="grid gap-2 text-xs">
              <p>
                Custo efetivo {f.cost === null ? "a confirmar" : brl(f.cost)}. Vincule apenas a
                despesa já lançada para este titular no mês de entrada.
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={r.evidence}
                  onChange={(e) => patch({ evidence: e.target.checked })}
                />
                Conferi extratos, comprovantes e autorizações.
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={r.resolved}
                  disabled={!!issue}
                  onChange={(e) => change({ ...r, resolved: e.target.checked })}
                />
                Concluir conferência da ocorrência
              </label>
              {issue && <p role="status">{issue}</p>}
            </div>
          </fieldset>
        </details>
        {!saved && !frozen && (
          <Button type="button" size="sm" variant="ghost" onClick={remove}>
            Desfazer inclusão
          </Button>
        )}
      </fieldset>
    </details>
  );
}
