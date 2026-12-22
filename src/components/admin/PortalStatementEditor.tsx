import { useEffect, useRef, useState } from "react";
import { Check, FileCheck2, Pencil, Plus, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { BrazilianDateInput } from "@/components/ui/brazilian-date-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MonthPicker } from "@/components/ui/month-picker";
import { formatCalendarDate, localISODate, parseCalendarDate } from "@/lib/local-date";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import {
  itemSchema,
  isReceipt,
  itemsSchema,
  kindLabel,
  monthSchema,
  statementTotals,
  type StatementItem,
  type StatementState,
} from "@/lib/portal-direct/statement-contract";
import { manageStatement } from "@/lib/portal-direct/statement.functions";

type Props = {
  propertyId: string;
  revision: string;
  label: string;
  ownerName: string;
  start: string;
  end: string | null;
  onClose: () => void;
};
type Ready = Extract<StatementState, { status: "ready" }>;
type Change =
  | { action: "save"; items: StatementItem[] }
  | { action: "approve"; itemId: string }
  | { action: "release"; confirmed: true };
type Decision = { title: string; detail: string; action: string; commit: () => void };
const brl = (amount: number) => (amount < 0 ? "-R$ " : "R$ ") + formatMoneyText(Math.abs(amount));

async function request(run: () => Promise<StatementState>): Promise<StatementState> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error()), 30000);
      }),
    ]);
  } catch {
    return { status: "unavailable" };
  } finally {
    window.clearTimeout(timer);
  }
}

export function PortalStatementEditor(props: Props) {
  const [month, setMonth] = useState(() => localISODate().slice(0, 7));
  // Cada competência e versão do vínculo tem seu próprio ciclo de leitura e edição.
  return (
    <MonthlyEditor
      key={JSON.stringify([props.propertyId, props.revision, month])}
      {...props}
      month={month}
      setMonth={setMonth}
    />
  );
}

function Summary({ items }: { items: StatementItem[] }) {
  const totals = statementTotals(items);
  if (totals.pending > 0)
    return (
      <div className="rounded-lg bg-amber-50 p-3 text-amber-950">
        <p className="flex flex-wrap justify-between gap-2">
          A conferir <strong>{brl(totals.pending)}</strong>
        </p>
        <p className="text-xs">
          Esses valores ficam fora dos totais. Edite ou retire os itens em conferência antes de
          liberar o mês.
        </p>
      </div>
    );
  if (items.every((item) => item.kind === "forecast"))
    return (
      <div className="rounded-lg bg-muted/60 p-3 tabular-nums">
        <p className="flex flex-wrap justify-between gap-2">
          Previsão de ganhos <strong>{brl(totals.forecast)}</strong>
        </p>
        <p className="text-xs text-muted-foreground">
          Saldo em apuração. Confira os pagamentos antes de fechar o mês.
        </p>
      </div>
    );
  const metrics = [
    ["Ganhos apurados", totals.earning],
    ["Descontos", totals.deduction],
    ["Recebido da Airbnb", totals.airbnb],
    ["Repassado pela Stayo", totals.transfer],
    ...(totals.outside ? [["Recebido fora da plataforma", totals.outside] as const] : []),
  ] as const;
  return (
    <div className="space-y-3 rounded-lg bg-muted/60 p-3 tabular-nums">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words font-semibold">{brl(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="flex flex-wrap justify-between gap-x-2 border-t pt-2 font-medium">
        {totals.balance < 0 ? "Saldo a compensar" : "Saldo a repassar"}{" "}
        <strong>{brl(totals.balance)}</strong>
      </p>
      <p className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
        Previsão fora do saldo <strong>{brl(totals.forecast)}</strong>
      </p>
    </div>
  );
}

function ItemEditor({
  start,
  end,
  item,
  month,
  cancel,
  apply,
}: {
  start: string;
  end: string | null;
  item: StatementItem | null;
  month: string;
  cancel: () => void;
  apply: (item: StatementItem) => void;
}) {
  const [kind, setKind] = useState<StatementItem["kind"]>(item?.kind ?? "forecast");
  const [date, setDate] = useState(item?.date ?? "");
  const [value, setValue] = useState(formatMoneyText(item?.amount));
  const [text, setText] = useState(item?.label ?? "");
  const first = start > month + "-01" ? start : month + "-01";
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
    .toISOString()
    .slice(0, 10);
  const paid = isReceipt(kind);
  const upper = paid
    ? localISODate()
    : kind !== "forecast" && last > localISODate()
      ? localISODate()
      : last;
  const max = end && end < upper ? end : upper;
  const amount = /^(?:R\$\s*)?(?:(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?|\d+\.\d{1,2})$/.test(
    value.trim(),
  )
    ? parseMoneyText(value)
    : null;
  const label = text.trim();
  const validLabel = itemSchema.shape.label.safeParse(label).success;
  const validValue = amount !== null && itemSchema.shape.amount.safeParse(amount).success;
  const validDate = !!parseCalendarDate(date) && date >= first && date <= max;
  return (
    <form
      className="space-y-4"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!validLabel || !validValue || !validDate) return;
        apply({ id: item?.id ?? crypto.randomUUID(), kind, date, amount, label });
      }}
    >
      <label className="block space-y-1">
        <span>Tipo de item</span>
        <select
          className="h-10 w-full rounded-md border bg-background px-2"
          value={kind}
          onChange={(e) => setKind(e.target.value as StatementItem["kind"])}
        >
          {(Object.keys(kindLabel) as StatementItem["kind"][]).map((k) => (
            <option key={k} value={k} disabled={k !== "forecast" && first > localISODate()}>
              {kindLabel[k]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 gap-3 min-[390px]:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <span>{paid ? "Data do recebimento" : "Data"}</span>
          <BrazilianDateInput
            key={max}
            aria-label="Data do item"
            value={date}
            min={first}
            max={max}
            required
            onValueChange={setDate}
          />
        </div>
        <label className="min-w-0 space-y-1">
          <span>Valor em reais</span>
          <Input
            inputMode="decimal"
            placeholder="1.234,56"
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
      </div>
      {kind === "pending" && (
        <p className="text-xs text-muted-foreground">
          Guarde o valor até conferir a origem e quem recebeu. Ele não entra no saldo ou no PDF.
        </p>
      )}
      {kind === "earning" && (
        <p className="text-xs text-muted-foreground">
          Use a parte líquida do proprietário. Para uma estadia com pagamento dividido, lance cada
          parcela uma vez e registre à parte o que o titular já recebeu.
        </p>
      )}
      {paid && (
        <p className="text-xs text-muted-foreground">
          Registre só o que o titular já recebeu. Esse valor reduz o saldo a repassar. Use a data do
          comprovante, mesmo após a competência.
        </p>
      )}
      {date && !validDate && (
        <p role="alert" className="text-xs text-destructive">
          Informe uma data entre {formatCalendarDate(first)} e {formatCalendarDate(max)}.
        </p>
      )}
      {value && !validValue && (
        <p role="alert" className="text-xs text-destructive">
          Informe um valor de R$ 0,01 a R$ 9.999.999,99 com até duas casas decimais.
        </p>
      )}
      <label className="block space-y-1">
        <span>{kind === "pending" ? "Descrição para conferência" : "Descrição no PDF"}</span>
        <Input
          value={text}
          maxLength={70}
          required
          placeholder="Ex. Reserva de 15 a 18/12"
          onChange={(e) => setText(e.target.value)}
        />
        <span className="block text-xs text-muted-foreground">
          Até 70 caracteres. Não inclua nomes, documentos ou outros dados pessoais.
        </span>
      </label>
      {text && !validLabel && (
        <p role="alert" className="text-xs text-destructive">
          Inclua pelo menos uma letra e até oito dígitos. Use apenas espaços, barra, vírgula, ponto,
          parênteses ou hífen como separadores.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={cancel}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!validLabel || !validValue || !validDate}>
          {item ? "Aplicar alteração" : "Incluir no rascunho"}
        </Button>
      </div>
    </form>
  );
}

function MonthlyEditor({
  propertyId,
  revision,
  label,
  ownerName,
  start,
  end,
  onClose,
  month,
  setMonth,
}: Props & { month: string; setMonth: (value: string) => void }) {
  const [state, setState] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<Exclude<StatementState["status"], "ready"> | null>(null);
  const failureBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure) failureBox.current?.scrollIntoView({ block: "nearest" });
  }, [failure]);
  const [draft, setDraft] = useState<StatementItem[] | null>(null);
  const [editing, edit] = useState<StatementItem | "new" | null>(null);
  const [decision, ask] = useState<Decision | null>(null);
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState<Change["action"] | "load" | null>("load");
  const [attempt, retry] = useState(0);
  const [invalidMonth, setInvalidMonth] = useState(false);
  const writing = useRef(false);
  const dirty = draft !== null || !!editing;
  const items = draft ?? state?.items ?? [];
  const validItems = itemsSchema.safeParse(items).success;
  const saved = !dirty && state?.saved;
  const published = saved && state.published;
  const approved = saved ? state.approved : [];
  const canRelease = !!(
    saved &&
    !published &&
    state.canRelease &&
    items.length &&
    items.every((item) => approved.includes(item.id))
  );

  useEffect(() => {
    let live = true;
    void request(() =>
      manageStatement({ data: { action: "load", propertyId, revision, month } }),
    ).then((result) => {
      if (!live) return;
      if (result.status === "ready") setState(result);
      else setFailure(result.status);
      setBusy(null);
    });
    return () => {
      live = false;
    };
  }, [propertyId, revision, month, attempt]);

  useEffect(() => {
    if (!dirty && (!busy || busy === "load")) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function leave(commit: () => void) {
    if (writing.current) return;
    if (!dirty) return commit();
    ask({
      title: "Descartar alterações não salvas?",
      detail: "A versão salva e os PDFs já publicados serão preservados.",
      action: "Descartar alterações",
      commit,
    });
  }
  function reload() {
    setBusy("load");
    setFailure(null);
    setDraft(null);
    setState(null);
    confirm(false);
    retry((n) => n + 1);
  }
  async function submit(change: Change) {
    if (writing.current || !state || busy || failure || editing) return;
    if (change.action === "release" && (!canRelease || !confirmed)) return;
    if (change.action === "approve" && (!saved || published || approved.includes(change.itemId)))
      return;
    writing.current = true;
    setBusy(change.action);
    confirm(false);
    const result = await request(() =>
      manageStatement({ data: { propertyId, revision, month, version: state.version, ...change } }),
    );
    if (result.status === "ready") {
      setState(result);
      setDraft(null);
    } else {
      // A resposta pode ter se perdido depois da gravação. Nunca reenviar automaticamente.
      setFailure(result.status);
      if (result.status === "denied") {
        setState(null);
        setDraft(null);
      }
    }
    writing.current = false;
    setBusy(null);
  }
  const locked = !!busy || !!failure;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) leave(onClose);
      }}
    >
      <DialogContent className="flex max-h-[94dvh] w-[calc(100%-1.5rem)] max-w-xl flex-col gap-0 rounded-xl p-0 text-sm">
        <DialogHeader className="shrink-0 border-b p-4 pr-10 text-left sm:px-6">
          <DialogTitle>Demonstrativo mensal</DialogTitle>
          <DialogDescription className="break-words pr-4">
            {label} · {ownerName}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto p-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MonthPicker
              aria-label="Competência do demonstrativo"
              value={month}
              className="h-10 sm:w-52"
              required
              disabled={!!busy}
              onValueChange={(value) => {
                const valid =
                  monthSchema.safeParse(value).success &&
                  value >= start.slice(0, 7) &&
                  (!end || value <= end.slice(0, 7));
                setInvalidMonth(!valid);
                if (value !== month && valid) leave(() => setMonth(value));
              }}
            />
            {state && !failure && (
              <span role="status" className="text-xs font-medium text-muted-foreground">
                {dirty
                  ? "Alterações não salvas"
                  : published
                    ? "PDF publicado"
                    : saved
                      ? "Rascunho privado"
                      : "Sugestões privadas"}
              </span>
            )}
          </div>
          {invalidMonth && <p role="alert">Selecione um mês dentro do período autorizado.</p>}
          {busy === "load" && <p role="status">Conferindo o demonstrativo…</p>}
          {failure && (
            <div
              ref={failureBox}
              role="alert"
              className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950"
            >
              <p>
                {failure === "denied"
                  ? "Acesso negado. Confira o perfil e o vínculo do imóvel."
                  : failure === "conflict"
                    ? "Há uma versão mais recente ou o vínculo mudou. Atualize antes de continuar."
                    : "Não foi possível confirmar a operação. Recarregue para conferir a versão salva."}
              </p>
              {failure !== "denied" && (
                <Button variant="outline" onClick={() => leave(reload)}>
                  Recarregar
                </Button>
              )}
            </div>
          )}
          {state &&
            (editing ? (
              <ItemEditor
                start={start}
                end={end}
                month={month}
                item={editing === "new" ? null : editing}
                cancel={() => edit(null)}
                apply={(item) => {
                  setDraft(
                    editing === "new"
                      ? [...items, item]
                      : items.map((i) => (i.id === item.id ? item : i)),
                  );
                  edit(null);
                }}
              />
            ) : (
              <>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  A edição vale só para o demonstrativo. Os lançamentos internos ficam intactos e
                  nenhum pagamento é feito.
                  {(state.hasPrevious || state.published) &&
                    !published &&
                    " O PDF anterior continua preservado."}
                </p>
                {!published && items.some((item) => item.kind === "airbnb") && (
                  <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-950">
                    A data sugerida para a Airbnb é a entrada da reserva. Confira a data e o valor
                    do crédito no extrato do titular antes de aprovar.
                  </p>
                )}
                {!!state.warnings.length && (
                  <ul className="space-y-1 rounded-lg bg-amber-50 p-3 text-xs text-amber-950">
                    {state.warnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                )}
                {!!items.length && <Summary items={items} />}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">
                    Itens{" "}
                    {saved && !published && (
                      <span className="text-xs font-normal text-muted-foreground">
                        · {approved.length} de {items.length} aprovados
                      </span>
                    )}
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked}
                    onClick={() => {
                      confirm(false);
                      edit("new");
                    }}
                  >
                    <Plus aria-hidden /> Adicionar item
                  </Button>
                </div>
                {!items.length && (
                  <p className="text-muted-foreground">Sem itens nesta competência.</p>
                )}
                {!validItems && (
                  <p role="alert" className="text-xs text-destructive">
                    Confira os itens antes de salvar. O limite é de 80 itens por mês.
                  </p>
                )}
                <ul className="divide-y">
                  {items.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0">
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex justify-between gap-2 font-medium">
                          <span className="min-w-0 break-words">{item.label}</span>
                          <span className="shrink-0 tabular-nums">{brl(item.amount)}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {kindLabel[item.kind]} · {formatCalendarDate(item.date)}
                        </p>
                      </div>
                      <div className="ml-auto flex items-center gap-1">
                        {saved &&
                          !published &&
                          item.kind !== "pending" &&
                          (approved.includes(item.id) ? (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-800">
                              <Check className="size-4" aria-hidden /> Aprovado
                            </span>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={locked}
                              aria-label={"Aprovar " + item.label}
                              onClick={() => void submit({ action: "approve", itemId: item.id })}
                            >
                              Aprovar
                            </Button>
                          ))}
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={locked}
                          aria-label={"Editar " + item.label}
                          onClick={() => {
                            confirm(false);
                            edit(item);
                          }}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={locked}
                          aria-label={"Retirar " + item.label}
                          onClick={() =>
                            ask({
                              title: "Retirar este item do demonstrativo?",
                              detail:
                                item.label +
                                " · " +
                                brl(item.amount) +
                                ". A alteração só será salva com o rascunho.",
                              action: "Retirar item",
                              commit: () => {
                                confirm(false);
                                setDraft(items.filter((i) => i.id !== item.id));
                              },
                            })
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
                {!failure && !saved && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      Confira cada sugestão antes de salvar. Ao salvar, todos os itens precisarão de
                      nova aprovação.
                    </p>
                    <Button
                      className="w-full"
                      disabled={locked || !validItems || (!items.length && draft === null)}
                      onClick={() => void submit({ action: "save", items })}
                    >
                      {busy === "save" ? "Salvando…" : "Salvar rascunho"}
                    </Button>
                  </div>
                )}
                {!failure && canRelease && (
                  <div className="space-y-3 rounded-lg border p-3">
                    <label className="flex items-start gap-2">
                      <Checkbox
                        checked={confirmed}
                        disabled={locked}
                        className="mt-0.5"
                        onCheckedChange={(v) => confirm(v === true)}
                      />
                      <span className="min-w-0 break-words">
                        Confirmo que <strong>{ownerName}</strong> pode receber o demonstrativo de{" "}
                        <strong>{label}</strong> de {month.slice(5)}/{month.slice(0, 4)}.
                      </span>
                    </label>
                    <p className="text-xs text-muted-foreground">
                      A versão publicada é imutável. O download no portal exige o CPF do titular.
                    </p>
                    <Button
                      className="w-full"
                      disabled={locked || !confirmed}
                      onClick={() => void submit({ action: "release", confirmed: true })}
                    >
                      <FileCheck2 aria-hidden />{" "}
                      {busy === "release" ? "Publicando…" : "Publicar PDF no portal"}
                    </Button>
                  </div>
                )}
                {saved && !failure && !canRelease && !published && !!items.length && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {busy === "approve"
                      ? "Registrando aprovação…"
                      : items.some((i) => i.kind === "pending")
                        ? "Confira os itens pendentes antes de aprovar."
                        : approved.length !== items.length
                          ? "Aprove cada item após conferir os valores e os comprovantes."
                          : "Publicação indisponível. Confira os avisos, o vínculo e o CPF cadastrado."}
                  </p>
                )}
                {published && !failure && (
                  <p role="status" className="text-sm text-emerald-800">
                    PDF disponível no portal após validação do CPF. Uma edição cria outro rascunho.
                  </p>
                )}
              </>
            ))}
        </div>
        <AlertDialog
          open={!!decision}
          onOpenChange={(open) => {
            if (!open) ask(null);
          }}
        >
          <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
            <AlertDialogHeader>
              <AlertDialogTitle>{decision?.title}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                {decision?.detail}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => decision?.commit()}>
                {decision?.action}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
