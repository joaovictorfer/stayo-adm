import { administrationCents } from "@/lib/payout-statement";
import { useState } from "react";
import { Pencil, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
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

type Row = {
  id: string;
  reservation_code?: string | null;
  guest_name: string;
  notes?: string | null;
  payout_flow: string;
  missing_amounts?: string[] | null;
  manual_amounts?: string[] | null;
  gross_cents: number;
  cleaning_cents: number;
  platform_fee_cents: number;
  owner_direct_cents: number;
};

export function PayoutAmountEditor({
  row,
  onSaved,
  feePercent,
}: {
  row: Row;
  onSaved: () => void;
  feePercent: number | null;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const missing = new Set(row.missing_amounts ?? []);

  const fields: PayoutAmountField[] = ["gross", "cleaning", "platform_fee"];
  if (row.payout_flow === "platform_auto") fields.push("owner_direct");
  const initial = (): Entry =>
    Object.fromEntries(
      fields.map(
        (f) => [f, missing.has(f) ? "" : formatMoneyText(row[`${f}_cents` as const])] as const,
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
  const net =
    pg === null || pc === null || pf === null
      ? null
      : pg - pc - (row.notes?.includes("[fee-netted]") ? 0 : pf);
  const stayoPart =
    net === null || feePercent === null ? null : administrationCents(net, feePercent);
  const brl = (c: number | null) =>
    c === null ? "—" : (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const changed = fields.filter((f) => missing.has(f) || parsed(f) !== row[`${f}_cents` as const]);
  const step1Ok =
    changed.length > 0 &&
    net !== null &&
    net >= 0 &&
    fields.every((f) => parsed(f) !== null) &&
    reason.trim().length >= 5;
  const mismatch = fields.filter(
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
      toast.success(
        r.changed
          ? "Valores salvos e registrados na ficha do imóvel."
          : "Nenhum valor foi alterado.",
      );
      setOpen(false);
      reset();
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar o ajuste.");
    } finally {
      setBusy(false);
    }
  };

  const isManual = (row.manual_amounts ?? []).length > 0;
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Lançar valores manualmente"
        title={isManual ? "Valores lançados manualmente — editar" : "Lançar valores manualmente"}
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className={
          missing.size ? "text-destructive hover:text-destructive" : "text-muted-foreground"
        }
      >
        <Pencil size={16} />
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!busy) setOpen(o);
        }}
      >
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Lançar valores · {row.reservation_code || "Reserva"}</DialogTitle>
            <DialogDescription>
              {row.guest_name}.{" "}
              {step === 1
                ? "Informe os valores e o motivo da alteração."
                : "Digite novamente os valores para confirmar o ajuste."}
            </DialogDescription>
          </DialogHeader>
          {step === 1 ? (
            <div className="space-y-3">
              {fields.map((f) => (
                <label key={f} className="block text-sm">
                  <span className="mb-1 flex justify-between font-medium">
                    {PAYOUT_FIELD_LABEL[f]}
                    {missing.has(f) && (
                      <span className="text-xs text-destructive">Não informado</span>
                    )}
                  </span>
                  <MoneyInput
                    value={vals[f] ?? ""}
                    placeholder="Informe o valor"
                    onValueChange={(t) => setVals((v) => ({ ...v, [f]: t }))}
                    aria-invalid={vals[f] !== "" && parsed(f) === null}
                  />
                  {f === "platform_fee" && missing.has(f) && (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      Digite 0 apenas se confirmou que não houve taxa.
                    </span>
                  )}
                </label>
              ))}
              <div
                className="grid grid-cols-3 gap-2 rounded-md bg-muted p-3 text-xs"
                aria-live="polite"
              >
                <div>
                  <span className="block text-muted-foreground">Valor líquido</span>
                  <strong className="text-sm tabular-nums">{brl(net)}</strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">
                    STAYO · {feePercent === null ? "a confirmar" : `${feePercent}%`}
                  </span>
                  <strong className="text-sm tabular-nums">{brl(stayoPart)}</strong>
                </div>
                <div>
                  <span className="block text-muted-foreground">
                    Proprietário · {feePercent === null ? "a confirmar" : `${100 - feePercent}%`}
                  </span>
                  <strong className="text-sm tabular-nums">
                    {brl(net === null || stayoPart === null ? null : net - stayoPart)}
                  </strong>
                </div>
                <p className="col-span-3 text-muted-foreground">
                  A taxa de limpeza e a taxa do canal ficam só aqui; a tela e o relatório mostram
                  apenas o valor líquido dividido.
                </p>
              </div>
              <label className="block text-sm">
                {net !== null && net < 0 && (
                  <span role="alert">As deduções ultrapassam o valor da reserva.</span>
                )}
                <span className="mb-1 block font-medium">Motivo da alteração</span>
                <Input
                  maxLength={500}
                  placeholder="Ex.: conforme extrato do Airbnb de 16/10"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              {changed.map((f) => (
                <label key={f} className="block text-sm">
                  <span className="mb-1 block font-medium">Confirme: {PAYOUT_FIELD_LABEL[f]}</span>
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
                <ShieldCheck size={16} className="shrink-0" />O ajuste fica salvo no banco, aparece
                no histórico da ficha do imóvel e não é apagado pela sincronização com o Guia STAYO.
              </p>
            </div>
          )}
          <DialogFooter className="gap-2">
            {step === 1 ? (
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
                  {busy ? "Salvando…" : "Salvar"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
