import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { BrazilianDateInput } from "@/components/ui/brazilian-date-input";
import { assignRoutine, markClean, markDirty, type CleaningRow } from "@/lib/api/op-cleaning-api";
import { formatCalendarDate } from "@/lib/local-date";

type Props = {
  row: CleaningRow | null;
  staff: { id: string; name: string }[];
  today: string;
  onClose: () => void;
  onDone: () => void;
};

export function CleanPropertyDialog({ row, ...props }: Props) {
  if (!row) return null;
  return <CleaningForm key={row.id} row={row} {...props} />;
}

function CleaningForm({ row, staff, today, onClose, onDone }: Props & { row: CleaningRow }) {
  // Nunca aproveitar o preço ou a equipe da saída de uma hospedagem futura.
  const [task, setTask] = useState(row.next && row.next.dueDate <= today ? row.next : null);
  const [requestId] = useState(() => crypto.randomUUID());
  const [staffId, setStaffId] = useState("");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(() =>
    formatMoneyText(Math.round((task?.amount ?? 160) * 100)),
  );
  const cents = parseMoneyText(amount);
  const assigned = !!task?.team.length;
  const alreadyDone = !task && row.status.lastCleaning === date;
  const save = useMutation({
    mutationFn: async () => {
      if (!task) {
        if (alreadyDone) throw new Error("Esta limpeza já foi registrada.");
        return markDirty(row.id, date, requestId);
      }
      if (!assigned) return assignRoutine(task, staffId);
      if (cents === null) throw new Error("Informe um valor válido.");
      await markClean(task, cents / 100);
      return null;
    },
    onSuccess: (next) => {
      onDone();
      if (next) {
        setTask(next);
        return;
      }
      toast.success(`Limpeza de ${row.property} concluída.`);
      onClose();
    },
    onError: (e) => {
      onDone();
      toast.error(e.message);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !save.isPending) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-md">
        <DialogHeader>
          <DialogTitle>Marcar {row.property} como limpo</DialogTitle>
        </DialogHeader>
        <form
          id="mark-property-clean"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!save.isPending) save.mutate();
          }}
        >
          {!task ? (
            <>
              <p className="text-sm">
                Não há limpeza em aberto até hoje. Crie uma rotina antes de registrar a equipe e o
                valor.
              </p>
              <label className="block space-y-1.5 text-sm font-medium">
                Quando
                <BrazilianDateInput
                  required
                  aria-label="Data da limpeza"
                  max={today}
                  className="admin-input h-11 w-full px-3"
                  value={date}
                  onValueChange={setDate}
                />
              </label>
              {alreadyDone && (
                <p role="status" className="text-sm text-muted-foreground">
                  Já há uma limpeza concluída nesse dia. Para solicitar outra, use “Sujo” no painel
                  de limpeza.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-sm">
                {task.fromReservation ? "Saída de hóspede" : "Limpeza solicitada"} ·{" "}
                {formatCalendarDate(task.dueDate)}
              </p>
              {assigned ? (
                <>
                  <ul className="space-y-1 text-sm">
                    {task.team.map((m) => (
                      <li key={m.staff_id} className="flex justify-between gap-2">
                        <span className="break-words">{m.name}</span>
                        <b>{m.share.toLocaleString("pt-BR")}%</b>
                      </li>
                    ))}
                  </ul>
                  <label className="block space-y-1.5 text-sm font-medium">
                    Valor total
                    <MoneyInput
                      required
                      aria-label="Valor da limpeza"
                      value={amount}
                      onValueChange={setAmount}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    Para alterar a equipe ou o rateio, edite a rotina antes de concluir.
                  </p>
                </>
              ) : (
                <>
                  <label className="block space-y-1.5 text-sm font-medium">
                    Quem limpou
                    <select
                      required
                      aria-label="Quem limpou"
                      className="admin-input h-11 w-full px-3"
                      value={staffId}
                      onChange={(e) => setStaffId(e.target.value)}
                    >
                      <option value="">Selecione</option>
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="text-xs text-muted-foreground">
                    {staff.length
                      ? "O vínculo atribui 100% ao profissional. Para dividir o valor, edite a equipe na rotina."
                      : "Nenhum profissional disponível. Confira Equipe e Meu Dia."}
                  </p>
                </>
              )}
            </>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            Fechar
          </Button>
          <Button
            type="submit"
            form="mark-property-clean"
            disabled={
              save.isPending ||
              (task ? (assigned ? cents === null : !staffId) : alreadyDone || !date)
            }
          >
            {save.isPending
              ? "Salvando…"
              : !task
                ? "Criar rotina"
                : !assigned
                  ? "Vincular profissional"
                  : "Confirmar limpeza"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
