import { useState, type ReactNode } from "react";
import { Pencil, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import {
  FEE_NETTED_MARKER,
  reservationSplit,
  type StatementReservation,
} from "@/lib/payout-statement";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  adjustPayoutAmounts,
  PAYOUT_FIELD_LABEL,
  type PayoutAmountField,
} from "@/lib/api/core-client";

const toCents = parseMoneyText;
type Entry = Partial<Record<PayoutAmountField, string>>;

type Row = StatementReservation & {
  id: string;
  reservation_code?: string | null;
  manual_amounts?: string[] | null;
};

function AmountField({
  field,
  pending,
  changed,
  children,
}: {
  field: PayoutAmountField;
  pending: boolean;
  changed: boolean;
  children: ReactNode;
}) {
  const input = (
    <label className="grid grid-cols-[minmax(0,1fr)_minmax(0,48%)] items-center gap-x-2 text-sm">
      {children}
    </label>
  );
  if (field !== "cleaning") return input;
  return (
    <details className="rounded-lg border px-3 pb-2 text-sm">
      <summary className="cursor-pointer pt-2 font-medium">
        Limpeza e enxoval {pending ? "· A confirmar" : changed ? "· Alterado" : ""}
      </summary>
      <div className="pt-2">{input}</div>
      <p className="mt-2 text-xs text-muted-foreground">
        Informe a limpeza e o enxoval juntos. Esse valor já faz parte do total da reserva e será
        descontado uma única vez, antes da divisão.
      </p>
    </details>
  );
}

export function PayoutAmountEditor({
  row,
  onSaved,
  feePercent,
}: {
  row: Row;
  onSaved: () => void;
  feePercent: number | null;
}) {
  const [openedRevision, setOpenedRevision] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const missing = new Set(row.missing_amounts ?? []);
  const classify = (field: PayoutAmountField) =>
    (field === "cleaning" || field === "platform_fee") && missing.has(`classify:${field}`);
  const needsEntry = (field: PayoutAmountField) => missing.has(field) || classify(field);

  // A limpeza continua no cálculo e na validação, mesmo quando o campo está recolhido.
  const fields: PayoutAmountField[] = ["gross", "cleaning", "platform_fee"];
  if (row.payout_flow === "platform_auto") fields.push("owner_direct");
  const feeNetted = row.notes?.includes(FEE_NETTED_MARKER);
  const label = (field: PayoutAmountField) =>
    field === "gross" && feeNetted ? "Valor após taxa do canal" : PAYOUT_FIELD_LABEL[field];
  // Uma atualização em segundo plano não pode transformar valores antigos em ajustes manuais.
  const revision = JSON.stringify([
    row.id,
    row.checkin_date,
    row.payout_flow,
    feeNetted,
    feePercent,
    row.manual_amounts,
    row.missing_amounts,
    fields.map((field) => row[`${field}_cents` as const]),
  ]);
  const stale = openedRevision !== null && openedRevision !== revision;
  const initial = (): Entry =>
    Object.fromEntries(
      fields.map(
        (f) => [f, needsEntry(f) ? "" : formatMoneyText(row[`${f}_cents` as const])] as const,
      ),
    );
  const [vals, setVals] = useState(initial);
  const [confirm, setConfirm] = useState<Entry>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const parsed = (f: PayoutAmountField) => toCents(vals[f] ?? "");
  const confirmParsed = (f: PayoutAmountField) => toCents(confirm[f] ?? "");
  const pg = parsed("gross"),
    pc = parsed("cleaning"),
    pf = parsed("platform_fee");
  const split =
    pg === null || pc === null || pf === null
      ? null
      : reservationSplit(
          { ...row, gross_cents: pg, cleaning_cents: pc, platform_fee_cents: pf },
          feePercent,
        );
  const exceedsGross = pg !== null && pc !== null && split !== null && pg < pc + split.fee;
  const brl = (c: number | null) =>
    c === null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  // Um zero pendente também precisa da segunda digitação e de registro no histórico.
  const changed = fields.filter((f) => needsEntry(f) || parsed(f) !== row[`${f}_cents` as const]);
  const step1Ok =
    !stale &&
    changed.length > 0 &&
    !exceedsGross &&
    fields.every((f) => parsed(f) !== null) &&
    reason.trim().length >= 5;
  const mismatch = changed.filter(
    (f) => (confirm[f] ?? "") !== "" && confirmParsed(f) !== parsed(f),
  );
  const step2Ok = changed.every((f) => confirmParsed(f) !== null && confirmParsed(f) === parsed(f));

  const reset = () => {
    setStep(1);
    setVals(initial());
    setConfirm({});
    setReason("");
  };
  const save = async () => {
    if (busy || step !== 2 || !step1Ok || !step2Ok) return;
    const amounts: Partial<Record<PayoutAmountField, number>> = {};
    const confirmation: Partial<Record<PayoutAmountField, number>> = {};
    for (const field of changed) {
      const amount = parsed(field);
      const repeated = confirmParsed(field);
      if (amount === null || repeated !== amount) return;
      amounts[field] = amount;
      confirmation[field] = repeated;
    }
    setBusy(true);
    try {
      const r = await adjustPayoutAmounts(row.id, amounts, confirmation, reason.trim());
      if (r.changed === changed.length) {
        toast.success("Ajuste salvo na reserva do ADM e registrado no histórico.");
      } else {
        toast.warning("Nem todos os valores foram registrados. Confira as pendências da reserva.");
      }
      setOpenedRevision(null);
      reset();
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar o ajuste.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          reset();
          setOpenedRevision(revision);
        }}
      >
        <Pencil size={16} aria-hidden />
        Revisar valores
      </Button>
      <Dialog
        open={openedRevision !== null}
        onOpenChange={(o) => {
          if (!busy && !o) setOpenedRevision(null);
        }}
      >
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-md grid-cols-1 gap-3 overflow-y-auto rounded-xl p-4 sm:p-5">
          <DialogHeader className="pr-7 text-left">
            <DialogTitle className="break-words leading-snug">
              {step === 1 ? "Revisar valores" : "Confirmar ajuste"} ·{" "}
              {row.reservation_code || "Reserva"}
            </DialogTitle>
            <DialogDescription>
              {step === 1
                ? "Confira a composição e informe o motivo do ajuste."
                : "Digite novamente apenas os valores ajustados."}
            </DialogDescription>
          </DialogHeader>
          {stale ? (
            <p role="alert" className="text-sm">
              Os dados da reserva mudaram. Feche e reabra a revisão para conferir os valores atuais.
            </p>
          ) : step === 1 ? (
            <div className="space-y-3">
              {fields.map((f) => (
                <AmountField
                  key={f}
                  field={f}
                  pending={needsEntry(f)}
                  changed={changed.includes(f)}
                >
                  <span className="font-medium">
                    {label(f)}
                    {needsEntry(f) && (
                      <span className="block text-xs text-muted-foreground">A confirmar</span>
                    )}
                  </span>
                  <MoneyInput
                    value={vals[f] ?? ""}
                    placeholder="—"
                    onValueChange={(t) => setVals((v) => ({ ...v, [f]: t }))}
                    aria-invalid={vals[f] !== "" && parsed(f) === null}
                  />
                  {f === "cleaning" && classify(f) && (
                    <span className="col-span-2 mt-1 text-xs text-muted-foreground">
                      Informe a limpeza deduzida no repasse. Digite 0 se não houve desconto.
                    </span>
                  )}
                  {f === "platform_fee" && needsEntry(f) && (
                    <span className="col-span-2 mt-1 text-xs text-muted-foreground">
                      Digite 0 apenas se confirmou que não houve taxa.
                    </span>
                  )}
                </AmountField>
              ))}
              {exceedsGross ? (
                <p className="text-sm text-destructive" role="alert">
                  As deduções ultrapassam o valor da reserva.
                </p>
              ) : (
                <div
                  className="space-y-1 rounded-lg bg-muted p-3 text-sm tabular-nums"
                  aria-live="polite"
                >
                  <div className="flex flex-wrap justify-between gap-x-2">
                    Hospedagem líquida <span>{brl(split?.base ?? null)}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-2">
                    <span>Stayo · {feePercent === null ? "a confirmar" : `${feePercent}%`}</span>
                    <span>{brl(split?.stayo ?? null)}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-2 font-semibold">
                    Proprietário <span>{brl(split?.owner ?? null)}</span>
                  </div>
                  <p className="pt-1 text-xs text-muted-foreground">
                    {feeNetted
                      ? "A taxa do canal já foi descontada."
                      : "A divisão usa o líquido da hospedagem."}
                  </p>
                </div>
              )}
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Motivo da alteração</span>
                <Input
                  maxLength={500}
                  placeholder="Informe ao menos 5 caracteres"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              {changed.includes("cleaning") && (
                <div className="rounded-lg border p-3 text-sm tabular-nums">
                  <p>Limpeza e enxoval já incluídos no total</p>
                  <p className="font-medium">Parcela do proprietário {brl(split?.owner ?? null)}</p>
                  {(row.closing_received_cents != null || row.payout_flow === "platform_auto") && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Confira o recebimento da plataforma após o ajuste.
                    </p>
                  )}
                </div>
              )}
              {changed.map((f) => (
                <label key={f} className="block text-sm">
                  <span className="mb-1 block font-medium">{label(f)}</span>
                  <Input
                    inputMode="decimal"
                    placeholder="Digite novamente"
                    autoComplete="off"
                    onPaste={(e) => e.preventDefault()}
                    value={confirm[f] ?? ""}
                    onChange={(e) => setConfirm((v) => ({ ...v, [f]: e.target.value }))}
                    aria-invalid={mismatch.includes(f)}
                  />
                  {mismatch.includes(f) && (
                    <span className="mt-1 block text-xs text-destructive">
                      Não confere com o valor digitado no passo 1.
                    </span>
                  )}
                </label>
              ))}
              <p className="flex gap-2 rounded-md bg-muted p-3 text-xs text-muted-foreground">
                <ShieldCheck size={16} className="shrink-0" />O ajuste fica na reserva do ADM e será
                mantido nas próximas importações. O Guia não será alterado.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            {stale ? (
              <Button type="button" disabled={busy} onClick={() => setOpenedRevision(null)}>
                Fechar
              </Button>
            ) : step === 1 ? (
              <Button
                type="button"
                disabled={!step1Ok || busy}
                onClick={() => {
                  setConfirm({});
                  setStep(2);
                }}
              >
                Conferir valores
              </Button>
            ) : (
              <>
                <Button variant="outline" type="button" disabled={busy} onClick={() => setStep(1)}>
                  Voltar
                </Button>
                <Button type="button" disabled={!step1Ok || !step2Ok || busy} onClick={save}>
                  {busy ? "Salvando…" : "Salvar na reserva"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
