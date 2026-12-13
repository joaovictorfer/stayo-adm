import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { canEditOwnerNotes, ownerNoteQuery, saveOwnerNote } from "@/lib/api/owner-notes";
import { useAuthSession } from "@/lib/auth/session";
import { formatBrasiliaDateTime } from "@/lib/local-date";
import type { OwnerNote } from "@/types/owner-note";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../ui/dialog";
import { Textarea } from "../../ui/textarea";
import { Section } from "./OwnerRegistrationSheet";

type Props = { ownerId: string | null; collapsible?: boolean };
export function OwnerNotesPanel({ ownerId, collapsible = false }: Props) {
  const { profile } = useAuthSession();
  return (
    <Notes
      key={JSON.stringify([profile?.id, ownerId])}
      ownerId={ownerId}
      collapsible={collapsible}
    />
  );
}

function Notes({ ownerId, collapsible }: Props) {
  const { profile } = useAuthSession();
  const client = useQueryClient();
  const options = ownerNoteQuery(ownerId ?? "", profile?.id);
  const connected = !!ownerId && !!profile?.active;
  const note = useQuery({ ...options, enabled: connected });
  const [editing, setEditing] = useState<{ original: OwnerNote | null; content: string } | null>(
    null,
  );
  const writer = canEditOwnerNotes(profile);
  const save = useMutation({
    mutationFn: async () => {
      if (!ownerId || !writer || !editing || !note.isSuccess)
        throw new Error("Não foi possível salvar.");
      return saveOwnerNote(ownerId, editing.original, editing.content);
    },
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: options.queryKey });
      client.setQueryData(options.queryKey, result);
      setEditing(null);
    },
    onError: () => {
      void note.refetch();
    },
  });
  const changed = editing !== null && editing.content !== (editing.original?.content ?? "");
  const outdated = editing && editing.original?.updatedAt !== note.data?.updatedAt;
  const close = () => {
    if (!save.isPending && (!changed || window.confirm("Descartar as alterações da nota?")))
      setEditing(null);
  };
  const content = !connected ? (
    <p className="text-sm">
      {!ownerId
        ? "Vincule um proprietário para consultar as notas."
        : "Notas desconectadas do Admin."}
    </p>
  ) : (
    <div className="space-y-2 text-sm">
      {note.isPending && <span>Consultando notas…</span>}
      {note.isError && (
        <p role="alert">
          Notas indisponíveis.{" "}
          <Button variant="link" size="sm" onClick={() => void note.refetch()}>
            Tentar novamente
          </Button>
        </p>
      )}
      {note.isSuccess && (
        <>
          <p className="whitespace-pre-wrap break-words">
            {note.data?.content || "Nenhuma observação interna."}
          </p>
          {note.data && (
            <p className="text-xs text-muted-foreground">
              Atualizada em {formatBrasiliaDateTime(note.data.updatedAt)}
            </p>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Somente para a equipe. Notas antigas deste navegador não foram transferidas para o Admin.
      </p>
      {writer && note.isSuccess && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            save.reset();
            setEditing({ original: note.data, content: note.data?.content ?? "" });
          }}
        >
          {note.data?.content ? <Pencil /> : <Plus />}
          {note.data?.content ? "Editar observação" : "Adicionar observação"}
        </Button>
      )}
      {writer && editing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Observação interna</DialogTitle>
              <DialogDescription>O proprietário não vê esta nota no portal.</DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label="Observação interna"
              rows={5}
              value={editing.content}
              disabled={save.isPending}
              onChange={(event) => setEditing({ ...editing, content: event.target.value })}
            />
            {outdated && note.isSuccess ? (
              <div role="alert" className="space-y-2 text-sm">
                <p>Outra sessão mudou a nota. Confira o conteúdo atual.</p>
                <p className="whitespace-pre-wrap break-words rounded bg-muted p-3">
                  {note.data?.content || "Nota vazia"}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    save.reset();
                    setEditing({ ...editing, original: note.data });
                  }}
                >
                  Revisei a versão atual
                </Button>
              </div>
            ) : note.isError ? (
              <p role="alert">
                A leitura falhou.{" "}
                <Button variant="link" onClick={() => void note.refetch()}>
                  Tentar novamente
                </Button>
              </p>
            ) : (
              save.isError && (
                <p role="alert">
                  Não foi possível salvar a nota. Confira a permissão e tente novamente.
                </p>
              )
            )}
            <DialogFooter>
              <Button variant="outline" disabled={save.isPending} onClick={close}>
                Cancelar
              </Button>
              <Button
                disabled={
                  !changed || !note.isSuccess || !!outdated || note.isFetching || save.isPending
                }
                onClick={() => save.mutate()}
              >
                {save.isPending ? "Salvando…" : "Salvar observação"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
  if (collapsible)
    return (
      <Section
        title="Observações internas"
        meta="Visível somente para a equipe STAYO"
        icon={<FileText />}
        status={
          connected && note.isSuccess
            ? { tone: "neutral", text: note.data?.content ? "1" : "0" }
            : null
        }
      >
        {content}
      </Section>
    );
  return (
    <section className="space-y-3 rounded-[var(--radius-card)] border bg-white p-4">
      <h2 className="text-sm font-medium">Notas internas</h2>
      {content}
    </section>
  );
}
