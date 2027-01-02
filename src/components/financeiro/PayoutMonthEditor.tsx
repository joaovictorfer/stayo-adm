import { PayoutIncidents } from "./PayoutIncidents";
import { useState, useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { reservationSplit } from "@/lib/payout-statement";
import {
  calculateClosing,
  canRemove,
  formSchema,
  type Entry,
  type MonthForm,
  type ClosingInput,
} from "@/lib/payout-month-document";
import {
  getMonthDocument,
  getClosedDocument,
  putMonthDocument,
} from "@/lib/payout-month-document.functions";

const brl = (n: number) => "R$ " + formatMoneyText(n);
const date = (iso: string) => iso.slice(5, 10).split("-").reverse().join("/");
const channels: Record<string, string> = {
  airbnb: "Airbnb",
  booking: "Booking",
  direta: "Direta",
  decolar: "Decolar",
  extra: "Extra",
  extension: "Prorrogação",
  no_show: "Não comparecimento",
  cancellation: "Cancelamento",
};
type Document = Awaited<ReturnType<typeof getMonthDocument>>;
type Props = {
  units: { id: string; label: string }[];
  implementationId: string;
  month: string;
  onSource: () => void;
  onSaved: () => void;
  onBusy: (value: boolean) => void;
  onDirty?: (value: boolean) => void;
  disabled: boolean;
  syncFailed: boolean;
};
export function PayoutMonthEditor(props: Props) {
  const read = useServerFn(getMonthDocument);
  const query = useQuery({
    queryKey: ["payout-document", props.implementationId, props.month],
    queryFn: () => read({ data: { implementationId: props.implementationId, month: props.month } }),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });
  if (query.isError)
    return (
      <div className="pa-warning" role="alert">
        Não foi possível abrir o histórico financeiro.{" "}
        <Button variant="outline" onClick={() => void query.refetch()}>
          Tentar de novo
        </Button>{" "}
        <Button variant="ghost" onClick={props.onSource}>
          Ver importação
        </Button>
      </div>
    );
  if (!query.data) return <p role="status">Conferindo a versão do mês…</p>;
  const doc = query.data;
  return (
    <Editor
      {...props}
      key={doc.revision + ":" + doc.basis}
      document={doc}
      refresh={async () => {
        const r = await query.refetch();
        if (r.error) throw r.error;
      }}
      disabled={props.disabled || query.isFetching}
    />
  );
}

function Editor({
  document: doc,
  units,
  onSource,
  onSaved,
  onBusy,
  onDirty,
  refresh,
  disabled,
  syncFailed,
}: Props & { document: Document; refresh: () => Promise<void> }) {
  const save = useServerFn(putMonthDocument);
  const previous = useServerFn(getClosedDocument);
  const { source, report } = doc;
  const { implementationId, month } = source;
  const [form, setForm] = useState<MonthForm>(doc.form);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [confirming, setConfirming] = useState(false);
  const result = calculateClosing(source, form);
  const frozen = !!report || doc.protected;
  const dirty = JSON.stringify(form) !== JSON.stringify(doc.form) || Object.keys(texts).length > 0;
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [onDirty, dirty]);
  const patch = (i: number, edit: Partial<Entry>) =>
    setForm((old) => ({
      ...old,
      rows: old.rows.map((row, n) => (i === n ? { ...row, ...edit } : row)),
    }));
  const field = (
    label: string,
    i: number,
    name: "gross" | "extra" | "cleaning" | "platform" | "received",
    readOnly = false,
  ) => {
    const key = i + name;
    const value = form.rows[i]![name];
    return (
      <label className="grid min-w-0 gap-1 text-xs font-medium">
        {label}
        <Input
          aria-label={label}
          aria-invalid={value === null}
          inputMode="decimal"
          placeholder="Informar"
          autoComplete="off"
          disabled={readOnly}
          className={value === null ? "border-amber-600" : ""}
          value={texts[key] ?? formatMoneyText(value)}
          onChange={(e) => {
            const t = e.target.value;
            if (!/^[\d.,]{0,16}$/.test(t)) return;
            setTexts((prev) => ({ ...prev, [key]: t }));
            const amount = parseMoneyText(t);
            patch(i, { [name]: name === "extra" ? (t === "" ? 0 : (amount ?? -1)) : amount });
          }}
          onBlur={() => {
            if (value !== null && value >= 0)
              setTexts((prev) => ({ ...prev, [key]: formatMoneyText(value) }));
          }}
        />
      </label>
    );
  };
  const valid = formSchema.safeParse(form).success;
  const missingRate = result.errors.some((m) => m.endsWith(" · Informe a administração."));
  const missingCredit = result.errors.filter((m) =>
    m.endsWith(" · Confirme quanto o proprietário recebeu."),
  ).length;
  const problems = [
    ...(missingRate ? ["Confirme a administração do mês."] : []),
    ...(missingCredit > 1
      ? ["Confirme os recebimentos nas " + missingCredit + " reservas pendentes."]
      : []),
    ...result.errors.filter(
      (m) =>
        !m.endsWith(" · Informe a administração.") &&
        !(missingCredit > 1 && m.endsWith(" · Confirme quanto o proprietário recebeu.")),
    ),
    ...result.blockers,
    ...(!valid ? ["Confira os números informados."] : []),
    ...(syncFailed ? ["A atualização falhou. Tente novamente."] : []),
  ];
  const run = async (action: ClosingInput["action"]) => {
    if (busy || disabled) return;
    if (action === "close" && !confirming) {
      setConfirming(true);
      return;
    }
    if (
      action === "reopen" &&
      !window.confirm("Criar um rascunho e manter o PDF desta versão no histórico?")
    )
      return;
    setBusy(true);
    onBusy(true);
    setFailure("");
    try {
      const res = await save({
        data: { implementationId, month, basis: doc.basis, revision: doc.revision, action, form },
      });
      if (!res.ok) {
        setFailure(res.message);
        return;
      }
      await refresh();
      onSaved();
      toast.success(
        action === "close"
          ? "Versão salva. Nenhum pagamento foi feito."
          : action === "reopen"
            ? "Mês reaberto. Versão anterior preservada."
            : "Rascunho salvo.",
        { position: "top-center", duration: 2200 },
      );
    } catch {
      setFailure(
        "Confira o histórico antes de tentar novamente. Não foi possível confirmar a gravação.",
      );
    } finally {
      setBusy(false);
      onBusy(false);
      setConfirming(false);
    }
  };
  const download = async (version: number, historical = false) => {
    setBusy(true);
    onBusy(true);
    try {
      const snapshot =
        version === 0
          ? {
              ledger: doc.ledger,
              owner: source.owner,
              historical: false,
              report: {
                property: source.property,
                month,
                version: 0,
                closedAt: new Date().toISOString(),
                lines: result.lines,
                expenses: result.expenses,
                transfers: result.transfers,
                balance: result.balance,
                preliminary: true,
              },
            }
          : await previous({ data: { implementationId, month, version, historical } });
      if (!snapshot.ledger) throw new Error("Atualize a conferência.");
      const { getPdfExtras } = await import("@/lib/pdf/payout-extras");
      const extras = snapshot.historical
        ? { coverUrl: null, ownerName: null, receipts: [] }
        : await getPdfExtras(implementationId, month, snapshot.owner, snapshot.ledger.expenses);
      const { downloadClosedReport } = await import("@/lib/pdf/payout-closed");
      await downloadClosedReport(snapshot.report, extras.coverUrl, {
        ledger: snapshot.ledger,
        historical: snapshot.historical,
        ownerName: extras.ownerName,
        receipts: extras.receipts,
      });
    } catch {
      toast.error("Não foi possível baixar este PDF. Tente novamente.");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };
  const net = report?.balance ?? result.balance;
  const canShow = !!report || (!result.errors.length && !result.incidentIssues.length && valid);
  const unknown = form.rows.some(
    (r, i) => r.received === null && !source.rows[i]?.fixed && !r.exclude,
  );
  return (
    <section
      aria-label="Conferência do mês"
      className="grid min-w-0 gap-4 rounded-xl border bg-card p-3 text-sm sm:p-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-muted-foreground">
            {report
              ? "Fechado · versão " +
                report.version +
                (report.preliminary ? " · relatório parcial" : "")
              : doc.revision
                ? "Rascunho salvo"
                : "Conferência mensal"}
            {dirty && !frozen ? " · alterações não salvas" : ""}
          </div>
          <h2 className="mt-1 text-xl font-semibold tracking-tight" aria-live="polite">
            {canShow
              ? (net < 0 ? "A compensar " : net === 0 ? "Saldo " : "A repassar ") +
                brl(Math.abs(net))
              : result.incidentIssues.length
                ? "Ocorrências em análise"
                : "Complete os valores abaixo"}
          </h2>
        </div>
        {report ? (
          <Button disabled={busy} onClick={() => void download(report.version)}>
            {report.preliminary ? "PDF parcial" : "Baixar PDF"}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy || !canShow} onClick={() => void download(0)}>
            PDF prévio
          </Button>
        )}
      </header>
      {canShow && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span>Cota {brl(result.share)}</span>
          <span>Já recebido {brl(result.received)}</span>
          <span>Despesas {brl(result.expenses)}</span>
          {result.transfers > 0 && <span>Repasses {brl(result.transfers)}</span>}
        </div>
      )}
      <PayoutIncidents
        source={source}
        units={units}
        stored={doc.form.incidents ?? []}
        valid={valid}
        rows={form.incidents ?? []}
        frozen={frozen || busy || disabled || confirming}
        onChange={(incidents) => setForm({ ...form, incidents })}
      />
      {doc.changed && (
        <p className="pa-warning">
          {report
            ? "A origem mudou. O fechamento continua com os valores salvos."
            : "A origem mudou. Confira as linhas atualizadas antes de salvar."}
        </p>
      )}
      {!report && (
        <p className="text-xs text-muted-foreground">
          Os ajustes valem só para este imóvel e mês. O extrato do canal e o cadastro permanecem
          como estão.
        </p>
      )}
      <fieldset className="grid min-w-0 gap-3" disabled={frozen || busy || disabled || confirming}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label className="grid gap-1 text-xs font-medium">
            Administração do mês (%)
            <Input
              className="max-w-44"
              inputMode="decimal"
              placeholder="Informe a taxa"
              value={texts["fee"] ?? form.fee?.toString().replace(".", ",") ?? ""}
              onChange={(e) => {
                const t = e.target.value;
                if (!/^\d{0,3}([.,]\d{0,2})?$/.test(t)) return;
                const n = Number(t.replace(",", "."));
                setTexts({ ...texts, fee: t });
                setForm({ ...form, fee: /\d/.test(t) && n <= 100 && n >= 0 ? n : null });
              }}
            />
          </label>
          {!frozen && doc.suggestion && form.fee === null && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!doc.suggestion) return;
                setForm({ ...form, fee: doc.suggestion.fee });
                setTexts({ ...texts, fee: String(doc.suggestion.fee).replace(".", ",") });
              }}
            >
              Usar {doc.suggestion.fee}% · proposta {doc.suggestion.code}
            </Button>
          )}
          {unknown && !frozen && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setForm({
                  ...form,
                  rows: form.rows.map((r, i) =>
                    r.received === null && !r.exclude && !source.rows[i]?.fixed
                      ? { ...r, received: 0 }
                      : r,
                  ),
                });
                setTexts(
                  Object.fromEntries(
                    Object.entries(texts).filter(([k]) => !k.endsWith("received")),
                  ),
                );
              }}
            >
              Stayo recebeu tudo nas pendentes
            </Button>
          )}
        </div>
        {source.rows.map((r, i) => {
          const edit = form.rows[i]!;
          const pct = r.pct ?? form.fee;
          const show =
            !edit.exclude &&
            pct !== null &&
            edit.gross !== null &&
            edit.cleaning !== null &&
            edit.platform !== null &&
            edit.extra >= 0;
          const split = reservationSplit(
            {
              payout_flow: "stayo",
              checkin_date: r.arrival,
              owner_direct_cents: 0,
              gross_cents: (edit.gross ?? 0) + edit.extra,
              cleaning_cents: edit.cleaning ?? 0,
              platform_fee_cents: r.netted ? 0 : (edit.platform ?? 0),
            },
            pct,
          );
          const needs =
            !show ||
            edit.received === null ||
            r.locked ||
            (!edit.checked && r.issues.includes("inconsistent"));
          return (
            <details
              key={r.id}
              className="rounded-lg border px-3"
              open={
                (!frozen &&
                  !edit.exclude &&
                  r.issues.some((k) => /cleaning|platform_fee|gross|inconsistent/.test(k))) ||
                undefined
              }
            >
              <summary className="cursor-pointer py-3 text-sm">
                <span className="float-right ml-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                  {frozen || r.item ? "Ver" : edit.exclude ? "Restaurar" : "Editar"}
                </span>
                <strong>
                  {date(r.arrival)} – {date(r.departure)}
                </strong>{" "}
                · {channels[r.channel] ?? "Outro"} {r.code}
                <span className="mt-1 block pl-4 text-xs font-medium">
                  {edit.exclude
                    ? "Fora do fechamento"
                    : (show && split.owner !== null
                        ? "Proprietário " + brl(split.owner)
                        : "Conferir valores") +
                      (edit.received === null
                        ? " · confirmar recebimento"
                        : edit.received > 0
                          ? " · já recebeu " + brl(edit.received)
                          : " · via Stayo")}
                  {needs && !edit.exclude && r.locked ? " · atualizar origem" : ""}
                </span>
              </summary>
              {!edit.exclude && (
                <div className="grid min-w-0 gap-3 border-t py-3">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                    {field("Bruto do canal", i, "gross", r.item)}
                    {field("Extra recebido pela Stayo", i, "extra", r.item)}
                    {field("Tarifa do canal", i, "platform", r.item || r.netted)}
                    {field("Limpeza e enxoval", i, "cleaning", r.item)}
                    {field("Proprietário já recebeu", i, "received", r.fixed)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Valores em reais. {r.netted ? "Tarifa já abatida na origem. " : ""}
                    {r.pct !== null ? "Taxa da linha " + r.pct + "%. " : ""}
                    {show
                      ? "Hospedagem líquida " +
                        brl(split.base) +
                        " · Stayo " +
                        brl(split.stayo ?? 0)
                      : "Preencha inclusive zero quando confirmado."}
                  </p>
                  {r.issues.includes("inconsistent") && (
                    <label className="flex gap-2">
                      <input
                        type="checkbox"
                        checked={edit.checked}
                        onChange={(e) => patch(i, { checked: e.target.checked })}
                      />
                      Conferi a divergência com o extrato.
                    </label>
                  )}
                  {r.pendingIdentity && (
                    <p className="text-xs">Titular a conferir no Guia. O PDF ficará parcial.</p>
                  )}
                </div>
              )}
              {canRemove(r, source) && !frozen && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mb-2"
                  disabled={!edit.exclude && (edit.received !== 0 || edit.extra > 0)}
                  onClick={() => patch(i, { exclude: !edit.exclude })}
                >
                  {edit.exclude ? "Restaurar reserva" : "Retirar do fechamento"}
                </Button>
              )}
            </details>
          );
        })}
        {result.adjusted && (
          <label className="grid gap-1 text-xs font-medium">
            Motivo dos ajustes
            <Input
              value={form.reason}
              maxLength={240}
              placeholder="Ex. Conferência do extrato e da limpeza"
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </label>
        )}
      </fieldset>
      {!report && !!problems.length && (
        <ul role="status" className="grid gap-1 text-sm text-amber-800 dark:text-amber-300">
          {[...new Set(problems)].map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {!!result.warnings.length && (
        <p className="text-xs text-muted-foreground">
          {result.warnings.join(" ")} O relatório fica parcial até nova conferência.
        </p>
      )}
      {failure && (
        <div role="alert" className="pa-warning">
          {failure}{" "}
          <Button
            variant="outline"
            onClick={() => void refresh().catch(() => toast.error("Falha ao recarregar."))}
          >
            Recarregar mês
          </Button>
        </div>
      )}
      {confirming && (
        <p role="alert">
          Confirmar o fechamento de {source.property} em {month} por {brl(net)}? A versão fica salva
          sem fazer pagamento.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {report ? (
          <Button
            variant="outline"
            disabled={doc.protected || busy || disabled}
            onClick={() => void run("reopen")}
          >
            Reabrir mês
          </Button>
        ) : (
          <>
            <Button
              disabled={busy || disabled || !!problems.length || frozen}
              onClick={() => void run("close")}
            >
              {busy ? "Salvando…" : confirming ? "Confirmar fechamento" : "Fechar mês"}
            </Button>
            {confirming ? (
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                Voltar
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={busy || disabled || frozen || !valid}
                onClick={() => void run("save")}
              >
                Salvar rascunho
              </Button>
            )}
          </>
        )}
        {report && doc.protected && (
          <Button variant="ghost" disabled={busy} onClick={onSource}>
            Repasses e comprovantes
          </Button>
        )}
        {!report && !confirming && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (
                !dirty ||
                window.confirm("Descartar as alterações não salvas e ver os dados originais?")
              )
                onSource();
            }}
          >
            Reservas e despesas de origem
          </Button>
        )}
      </div>
      {!!doc.versions.length && (
        <details>
          <summary className="cursor-pointer text-xs font-medium">
            Histórico de fechamentos ({doc.versions.length})
          </summary>
          <div className="flex flex-wrap gap-2 py-2">
            {doc.versions.map((n) => (
              <Button
                variant="outline"
                size="sm"
                key={n}
                disabled={busy}
                onClick={() => void download(n, true)}
              >
                PDF · versão {n}
              </Button>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
