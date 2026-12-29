import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { parseMoneyText, formatMoneyText } from "@/lib/money-input";
import { recordPayoutReceipt } from "@/lib/stayo-central/payout-audit.functions";
import type { PropertyAudit } from "@/lib/payout-audit";

export type ReceiptChoice = PropertyAudit["receipts"][number];
const price = (c: number) => "R$ " + formatMoneyText(c);
export function PayoutReceiptEditor({
  choice,
  month,
  implementationId,
  onSaved,
}: {
  choice: ReceiptChoice;
  month: string;
  implementationId: string;
  onSaved: () => void;
}) {
  const save = useServerFn(recordPayoutReceipt);
  const [mode, setMode] = useState<"stayo" | "partial" | "full" | null>(null);
  const [value, setValue] = useState("");
  const [repeat, setRepeat] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const amount = mode === "full" ? choice.limit : mode === "stayo" ? 0 : parseMoneyText(value);
  const confirmed = parseMoneyText(repeat);
  const valid =
    mode !== null &&
    amount !== null &&
    amount >= 0 &&
    amount <= choice.limit &&
    (mode !== "partial" || (amount > 0 && amount < choice.limit));
  const apply = async () => {
    if (!valid || amount === null || amount !== confirmed || reason.trim().length < 10 || busy)
      return;
    setBusy(true);
    try {
      await save({
        data: {
          month,
          implementationId,
          id: choice.id,
          updated_at: choice.updated_at,
          revision: choice.revision,
          amount,
          confirmation: confirmed,
          limit: choice.limit,
          reason: reason.trim(),
        },
      });
      toast.success("Recebimento registrado. Nenhum pagamento realizado.");
      onSaved();
    } catch {
      toast.error("A gravação não foi confirmada. Confira a versão da reserva e tente novamente.");
      onSaved();
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="pr-receipt">
      <summary>
        {choice.revision ? "Revisar recebimento" : "Quem recebeu a parte do proprietário?"}
      </summary>
      <fieldset disabled={busy}>
        <legend>Parcela do proprietário · {price(choice.limit)}</legend>
        <div className="pr-options">
          {(
            [
              ["stayo", "Stayo repassa tudo"],
              ["partial", "Plataforma pagou parte"],
              ["full", "Plataforma pagou tudo"],
            ] as const
          )
            .filter(([k]) => k === "stayo" || (choice.allowCredit && choice.limit > 0))
            .map(([k, title]) => (
              <button
                type="button"
                key={k}
                aria-pressed={mode === k}
                onClick={() => {
                  setMode(k);
                  setValue("");
                  setRepeat("");
                }}
              >
                {title}
              </button>
            ))}
        </div>
        {mode && (
          <>
            {mode === "partial" && (
              <label>
                Já recebido pelo proprietário
                <MoneyInput
                  aria-label="Já recebido pelo proprietário"
                  value={value}
                  onValueChange={setValue}
                />
              </label>
            )}
            {valid && amount !== null ? (
              <div className="pr-receipt-total" aria-live="polite">
                <span>
                  Recebido direto <b>{price(amount)}</b>
                </span>
                <span>
                  Falta a Stayo repassar <b>{price(choice.limit - amount)}</b>
                </span>
              </div>
            ) : (
              <p className="text-sm">
                Informe um valor entre zero e {price(choice.limit)}. Para o valor exato, escolha uma
                das opções de pagamento integral.
              </p>
            )}
            <label>
              Digite novamente o valor já recebido, inclusive se for zero
              <MoneyInput
                aria-label="Confirmar valor recebido"
                value={repeat}
                onValueChange={setRepeat}
              />
            </label>
            {!!repeat && confirmed !== amount && <p role="alert">Os valores não conferem.</p>}
            <label>
              Como você conferiu?
              <Input
                value={reason}
                maxLength={300}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Fonte da conferência, sem dados pessoais"
              />
            </label>
            <p className="pr-caption">
              Registre somente o pagamento da plataforma referente a esta reserva. Extras e
              transferências da Stayo são lançados separadamente.
            </p>
            <Button
              disabled={!valid || amount !== confirmed || reason.trim().length < 10 || busy}
              onClick={() => void apply()}
            >
              {busy ? "Salvando…" : "Salvar sem pagar"}
            </Button>
          </>
        )}
      </fieldset>
    </details>
  );
}
