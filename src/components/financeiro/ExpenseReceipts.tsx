import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Paperclip, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  listExpenseReceipts,
  setExpenseReceiptSharing,
} from "@/lib/payout-expense-receipts.functions";
import { receiptLimit } from "@/lib/payout-pix";

export type ReceiptChoice = { file: File; share: boolean };
export type SaveReceipt = (expenseId: string, choice: ReceiptChoice) => Promise<void>;

export function ExpenseReceiptPicker({
  owner,
  choice,
  onChange,
  disabled,
}: {
  owner: boolean;
  choice: ReceiptChoice | null;
  onChange: (choice: ReceiptChoice | null) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-2 text-xs sm:col-span-full">
      <label className="grid min-w-0 gap-1">
        Recibo da despesa · PDF, JPG ou PNG de até 10 MB
        <Input
          className="min-w-0 max-w-full"
          type="file"
          disabled={disabled}
          accept="application/pdf,image/jpeg,image/png"
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (
              file &&
              (!file.size ||
                file.size > receiptLimit ||
                !["application/pdf", "image/jpeg", "image/png"].includes(file.type))
            ) {
              input.value = "";
              onChange(null);
              toast.error("Selecione um PDF, JPG ou PNG de até 10 MB.");
              return;
            }
            onChange(file ? { file, share: false } : null);
          }}
        />
      </label>
      {choice && owner && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            disabled={disabled}
            checked={choice.share}
            onChange={(event) => onChange({ ...choice, share: event.target.checked })}
          />
          Conferi o arquivo e autorizo a inclusão nos PDFs deste mês para o proprietário.
        </label>
      )}
      {choice && !choice.share && (
        <span className="text-muted-foreground">Uso interno do financeiro.</span>
      )}
    </div>
  );
}

export function ExpenseReceipts({
  impl,
  month,
  expense,
  ownerId,
  save,
  disabled,
}: {
  impl: string;
  month: string;
  ownerId: string;
  expense: { id: string; charged_to_owner: boolean; occurred_on: string; amount_cents: number };
  save: SaveReceipt;
  disabled: boolean;
}) {
  const read = useServerFn(listExpenseReceipts);
  const change = useServerFn(setExpenseReceiptSharing);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<ReceiptChoice | null>(null);
  const [revision, setRevision] = useState(0);
  const receipts = useQuery({
    queryKey: ["expense-receipts", impl, month, ownerId],
    queryFn: () => read({ data: { implementationId: impl, month, expectedOwnerId: ownerId } }),
    enabled: open,
    retry: 1,
    gcTime: 0,
    refetchInterval: 180000,
    refetchOnWindowFocus: "always",
  });
  const files = receipts.data?.filter(
    (r) =>
      r.expenseId === expense.id &&
      r.date === expense.occurred_on &&
      r.amount === expense.amount_cents,
  );
  async function toggle(file: NonNullable<typeof files>[number]) {
    if (busy || disabled || !expense.charged_to_owner) return;
    if (
      !file.share &&
      !window.confirm(
        "Conferiu o recibo e autoriza incluí-lo nos próximos PDFs deste proprietário?",
      )
    )
      return;
    setBusy(true);
    try {
      await change({
        data: {
          implementationId: impl,
          month,
          expectedOwnerId: ownerId,
          expenseId: expense.id,
          receiptId: file.receiptId,
          revision: file.revision,
          share: !file.share,
        },
      });
      toast.success(
        file.share ? "Recibo mantido apenas no ADM." : "Recibo incluído nos próximos PDFs.",
      );
    } catch {
      toast.error("Confira a autorização do recibo e tente novamente.");
    } finally {
      await receipts.refetch();
      setBusy(false);
    }
  }
  async function attach() {
    if (!choice || busy || disabled) return;
    setBusy(true);
    try {
      await save(expense.id, {
        file: choice.file,
        share: choice.share && expense.charged_to_owner,
      });
      setChoice(null);
      setRevision((n) => n + 1);
      toast.success("Recibo salvo na despesa.");
    } catch {
      toast.error("Não foi possível confirmar o anexo. Confira os recibos e tente novamente.");
      await receipts.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        disabled={busy || disabled}
        onClick={() => {
          setChoice(null);
          setOpen(!open);
        }}
      >
        <Paperclip size={14} />
        Recibos
      </Button>
      {open && (
        <div className="grid min-w-0 basis-full gap-2 rounded-lg bg-muted/40 p-3 text-xs">
          {receipts.isError ? (
            <div role="alert">
              Não foi possível consultar os recibos.
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void receipts.refetch()}
              >
                Tentar novamente
              </Button>
            </div>
          ) : receipts.isFetching || !files ? (
            <span role="status">Consultando recibos…</span>
          ) : files.length ? (
            files.map((file, i) => (
              <div
                key={file.receiptId}
                className="flex items-center justify-between flex-wrap gap-2"
              >
                <a
                  href={file.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex flex-wrap items-center gap-2 underline"
                >
                  <ExternalLink size={13} />
                  Abrir recibo {i + 1} · {file.share ? "PDF do proprietário" : "Interno"}
                </a>
                {expense.charged_to_owner && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || disabled}
                    onClick={() => void toggle(file)}
                  >
                    {file.share ? "Retirar do PDF" : "Incluir no PDF"}
                  </Button>
                )}
              </div>
            ))
          ) : (
            <span className="text-muted-foreground">Nenhum recibo anexado.</span>
          )}
          <ExpenseReceiptPicker
            key={revision}
            owner={expense.charged_to_owner}
            choice={choice}
            disabled={busy || disabled}
            onChange={setChoice}
          />
          {choice && (
            <Button
              type="button"
              className="justify-self-start"
              size="sm"
              disabled={busy || disabled}
              onClick={() => void attach()}
            >
              {busy ? "Anexando…" : "Anexar recibo"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
