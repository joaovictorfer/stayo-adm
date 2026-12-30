import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmPayoutFlow } from "@/lib/stayo-central/payout-audit.functions";
import type { PropertyAudit } from "@/lib/payout-audit";

const day = (iso: string) => iso.slice(5).split("-").reverse().join("/");

export function PayoutAuditDetail({
  audit,
  month,
  disabled,
  onSaved,
}: {
  audit: PropertyAudit;
  month: string;
  disabled: boolean;
  onSaved: () => Promise<void>;
}) {
  const confirmFlow = useServerFn(confirmPayoutFlow);
  const [ids, setIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const choices = audit.toConfirm;
  const save = async () => {
    const snapshot = choices
      .filter((c) => ids.includes(c.id))
      .map(({ id, updated_at }) => ({ id, updated_at }));
    if (
      !snapshot.length ||
      saving ||
      disabled ||
      !window.confirm(
        "Confirmar que a Stayo fará o repasse integral ao proprietário em " +
          snapshot.length +
          " reserva(s)? Nenhum pagamento será feito.",
      )
    )
      return;
    setSaving(true);
    try {
      await confirmFlow({
        data: { implementationId: audit.implementationId, month, snapshot, reason: reason.trim() },
      });
      toast.success("Confirmação registrada. Nenhum pagamento efetuado.");
      setIds([]);
      setReason("");
    } catch {
      toast.error("Não foi possível confirmar. Revise os dados atualizados.");
    } finally {
      await onSaved();
      setSaving(false);
    }
  };
  // A pendência de titular já aparece na linha da reserva.
  if (
    !audit.issues.length ||
    (!choices.length &&
      !audit.flowPending &&
      !audit.sourceMismatch &&
      audit.issues.every((issue) => issue.endsWith(" · conferir titular")))
  )
    return null;
  return (
    <div className="pa-warning">
      <details>
        <summary>
          {audit.issues[0]}
          {audit.issues.length > 1 ? " · mais " + (audit.issues.length - 1) : ""}
        </summary>
        <ul className="mt-2 list-disc pl-5">
          {audit.issues.slice(1).map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
        {audit.missing > 0 && (
          <p>Use Atualizar para importar as reservas após conferir o imóvel.</p>
        )}
        {audit.flowPending && (
          <p>
            Confira o extrato. Se a plataforma pagou parte ou a totalidade, abra a reserva e
            registre quanto o proprietário recebeu.
          </p>
        )}
      </details>
      {choices.length > 0 && (
        <details className="mt-2">
          <summary>Stayo vai repassar a parte integral ({choices.length})</summary>
          <fieldset disabled={saving || disabled} className="mt-3 grid gap-3">
            <p>
              Selecione apenas reservas em que o proprietário ainda não recebeu nada, nem pela
              plataforma nem por adiantamento.
            </p>
            {choices.length > 1 && (
              <label>
                <input
                  type="checkbox"
                  checked={ids.length === choices.length}
                  onChange={(e) => setIds(e.target.checked ? choices.map((c) => c.id) : [])}
                />{" "}
                Todas deste imóvel
              </label>
            )}
            <div className="flex flex-wrap gap-3">
              {choices.map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={ids.includes(c.id)}
                    onChange={(e) =>
                      setIds(e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id))
                    }
                  />{" "}
                  {c.code} · {day(c.arrival)} a {day(c.departure)}
                </label>
              ))}
            </div>
            <label>
              Como você conferiu?
              <Input
                value={reason}
                maxLength={300}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Informe a fonte, sem dados pessoais"
              />
            </label>
            <Button
              disabled={!ids.length || ids.length > 100 || reason.trim().length < 10}
              onClick={() => void save()}
            >
              {saving ? "Salvando…" : "Confirmar sem pagar (" + ids.length + ")"}
            </Button>
          </fieldset>
        </details>
      )}
    </div>
  );
}
