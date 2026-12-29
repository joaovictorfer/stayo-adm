import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { payoutItemLabels, savePayoutItem, type PayoutItemKind } from "@/lib/api/core-client";
import {
  isClosingItem,
  payoutFee,
  reservationAdminPercent,
  reservationSplit,
  type StatementReservation,
} from "@/lib/payout-statement";

type Item = StatementReservation & {
  id: string;
  reservation_code: string | null;
  closing_id?: string | null;
  closing_revision?: number | null;
  closing_nights?: number | null;
  closing_source?: string | null;
};
type Props = {
  projectId: string;
  month: string;
  fee: number | null;
  row?: Item;
  cancellation?: { code: string; arrival: string };
  onSaved: () => void;
};
export function PayoutItemEditor(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { row } = props;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next);
      }}
    >
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        {props.cancellation
          ? "Lançar multa"
          : !row
            ? "Lançar cancelamento ou não comparecimento"
            : isClosingItem(row)
              ? "Editar lançamento"
              : "Extras e observações"}
      </Button>
      {open && (
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <Editor {...props} busy={busy} setBusy={setBusy} close={() => setOpen(false)} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Editor({
  projectId,
  month,
  fee,
  row,
  cancellation,
  onSaved,
  busy,
  setBusy,
  close,
}: Props & { busy: boolean; setBusy: (b: boolean) => void; close: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const existing = !!row && isClosingItem(row);
  const [kind, setKind] = useState<PayoutItemKind>(
    row?.closing_kind ?? (row ? "extension" : "cancellation"),
  );
  const noteOnly = kind === "note";
  const editing = !!row?.closing_id && row.closing_kind === kind;
  const [date, setDate] = useState(row?.checkin_date ?? cancellation?.arrival ?? "");
  const [code, setCode] = useState(
    row?.reservation_code?.trim() || row?.id || cancellation?.code || "",
  );
  const [amount, setAmount] = useState(existing && row ? formatMoneyText(row.gross_cents) : "");
  const [confirm, setConfirm] = useState("");
  const [percent, setPercent] = useState(
    String((row ? reservationAdminPercent(row, fee) : fee) ?? "").replace(".", ","),
  );
  const [nights, setNights] = useState(String(row?.closing_nights || 1));
  const [note, setNote] = useState(row?.closing_note ?? "");
  const [reason, setReason] = useState("");
  const [voided, setVoid] = useState(false);
  const [review, setReview] = useState(false);
  const cents = noteOnly ? 0 : parseMoneyText(amount);
  const pct = noteOnly ? 0 : payoutFee(percent.replace(",", "."));
  const days = kind === "extension" ? Number(nights) : 0;
  const replace = kind === "cancellation" || kind === "no_show";
  const valid =
    !!code.trim() &&
    date.startsWith(month + "-") &&
    (noteOnly
      ? !!note.trim()
      : cents !== null &&
        cents > 0 &&
        cents <= 100000000 &&
        pct !== null &&
        /^\d{1,3}([.,]\d{1,2})?$/.test(percent)) &&
    (kind !== "extension" || (Number.isInteger(days) && days > 0 && days <= 365)) &&
    reason.trim().length >= 5;
  const preview =
    cents !== null && pct !== null
      ? reservationSplit(
          {
            payout_flow: "stayo",
            gross_cents: cents,
            platform_fee_cents: 0,
            cleaning_cents: 0,
            owner_direct_cents: 0,
            checkin_date: date,
          },
          pct,
        )
      : null;
  const repeated = noteOnly ? 0 : parseMoneyText(confirm);
  const save = async () => {
    if (!valid || busy || !review || cents === null || pct === null || repeated !== cents) return;
    setBusy(true);
    try {
      await savePayoutItem({
        itemId: editing ? row!.closing_id! : key,
        revision: editing ? row!.closing_revision! : 0,
        projectId,
        sourceId: existing ? (row?.closing_source ?? null) : (row?.id ?? null),
        code: code.trim(),
        date,
        kind,
        nights: days,
        cents,
        percent: pct,
        note: note.trim(),
        reason: reason.trim(),
        voided,
        confirmation: repeated,
      });
      toast.success(
        voided ? "Lançamento anulado. Histórico preservado." : "Fechamento atualizado.",
      );
      close();
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Confira o lançamento.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{review ? "Conferir lançamento" : "Ajustar fechamento"}</DialogTitle>
        <DialogDescription>
          {row
            ? row.reservation_code || "Reserva do mês"
            : cancellation?.code || "Reserva ausente do relatório"}{" "}
          · {month.split("-").reverse().join("/")}
          <br />
          Ajuste financeiro sem alterar a estadia no Guia ou a escala de limpeza.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 text-sm">
        {!review && (
          <>
            <label className="grid gap-1">
              Lançamento
              <select
                className="h-10 rounded-md border bg-background px-2"
                disabled={existing}
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as PayoutItemKind;
                  setKind(next);
                  setNote(next === "note" ? (row?.closing_note ?? "") : "");
                  setVoid(false);
                }}
              >
                {Object.entries(payoutItemLabels)
                  .filter(([k]) => row || k === "cancellation" || k === "no_show")
                  .map(([k, l]) => (
                    <option value={k} key={k}>
                      {l}
                    </option>
                  ))}
              </select>
            </label>
            {cancellation && (
              <p>
                Entrada prevista em {date.split("-").reverse().join("/")}. Confirme no extrato
                somente a multa líquida recebida pela Stayo.
              </p>
            )}
            {!row && !cancellation && (
              <div className="grid grid-cols-2 gap-3">
                <label>
                  Código da reserva
                  <Input value={code} maxLength={100} onChange={(e) => setCode(e.target.value)} />
                </label>
                <label>
                  Entrada prevista
                  <Input
                    type="date"
                    value={date}
                    min={month + "-01"}
                    max={new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(-2)), 0))
                      .toISOString()
                      .slice(0, 10)}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
              </div>
            )}
            {kind === "extension" && (
              <label>
                Diárias adicionais
                <Input
                  type="number"
                  min={1}
                  max={365}
                  value={nights}
                  onChange={(e) => setNights(e.target.value)}
                />
              </label>
            )}
            {!noteOnly && (
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
                <label>
                  Líquido recebido pela STAYO
                  <MoneyInput value={amount} onValueChange={setAmount} />
                </label>
                <label>
                  Gestão (%)
                  <Input
                    inputMode="decimal"
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                  />
                </label>
              </div>
            )}
            <label>
              Observação no PDF{!noteOnly ? " (opcional)" : ""}
              <Textarea
                maxLength={240}
                value={note}
                placeholder="Sem documentos ou informações privadas"
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {editing && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={voided}
                  onChange={(e) => setVoid(e.target.checked)}
                />
                Anular este lançamento e manter o histórico
              </label>
            )}
            <label>
              Motivo interno
              <Input
                maxLength={500}
                value={reason}
                placeholder="Referência da conferência"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </>
        )}
        {review && (
          <div className="space-y-1 break-words">
            <b>
              {voided ? "Anular · " : ""}
              {payoutItemLabels[kind]} · {code}
            </b>
            <p>
              {date.split("-").reverse().join("/")}
              {days ? " · " + days + " diária(s)" : ""}
            </p>
            {note && <p>PDF · {note}</p>}
            <p>Interno · {reason}</p>
          </div>
        )}
        {!noteOnly && (
          <>
            <p className="rounded-md bg-muted p-3 text-xs">
              {voided
                ? "O lançamento sairá do cálculo. Uma hospedagem substituída voltará ao demonstrativo."
                : replace
                  ? "Apenas a taxa recebida entra no cálculo. Ela substitui a hospedagem original, sem deduzir outra limpeza."
                  : "Inclua somente o valor adicional, já descontadas as taxas externas. O pagamento direto da plataforma fica separado."}
            </p>
            {preview && (
              <div aria-live="polite" className="rounded-md border p-3 tabular-nums">
                <p>Líquido · R$ {formatMoneyText(preview.base)}</p>
                <p>
                  STAYO ({pct}%) · R$ {formatMoneyText(preview.stayo)}
                </p>
                <b>Proprietário · R$ {formatMoneyText(preview.owner)}</b>
              </div>
            )}
            {review && (
              <label>
                Confirme o valor líquido
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  value={confirm}
                  onPaste={(e) => e.preventDefault()}
                  onChange={(e) => setConfirm(e.target.value)}
                />
                {confirm && repeated !== cents && <span role="alert">O valor não confere.</span>}
              </label>
            )}
          </>
        )}
      </div>
      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => (review ? setReview(false) : close())}
        >
          {review ? "Voltar" : "Cancelar"}
        </Button>
        {review ? (
          <Button type="button" disabled={busy || repeated !== cents} onClick={() => void save()}>
            {busy ? "Salvando…" : voided ? "Confirmar anulação" : "Salvar lançamento"}
          </Button>
        ) : (
          <Button
            type="button"
            disabled={!valid}
            onClick={() => {
              setConfirm("");
              setReview(true);
            }}
          >
            Conferir
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
