import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Users } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { importCentralOwners } from "@/lib/stayo-central/sync.functions";

type ImportResult = Awaited<ReturnType<typeof importCentralOwners>>;

export function OwnerImportDialog({
  compact = false,
  disabled = false,
}: {
  compact?: boolean;
  disabled?: boolean;
}) {
  const invoke = useServerFn(importCentralOwners);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"preview" | "confirm" | null>(null);
  const running = useRef(false);
  const preview = result?.mode === "preview";
  const canConfirm = preview && result.linked > 0 && !!result.revision;

  const run = async (mode: "preview" | "confirm") => {
    if (running.current || disabled || (mode === "confirm" && !canConfirm)) return;
    running.current = true;
    setPending(mode);
    setError("");
    setResult(null);
    try {
      const response =
        mode === "confirm" && result
          ? await invoke({ data: { mode: "confirm", revision: result.revision } })
          : await invoke({ data: { mode: "preview" } });
      setResult(response);
    } catch {
      setError(
        mode === "confirm"
          ? "Não foi possível concluir a importação. Algumas fichas podem ter sido atualizadas. Confira os vínculos e atualize a prévia antes de tentar novamente."
          : "Não foi possível gerar a prévia. Confira sua permissão e tente novamente.",
      );
    } finally {
      if (mode === "confirm") {
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ["owners"] }),
          queryClient.invalidateQueries({ queryKey: ["implementations"] }),
          queryClient.invalidateQueries({ queryKey: ["payout", "props"] }),
        ]);
      }
      running.current = false;
      setPending(null);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (running.current) return;
        setOpen(next);
        setError("");
        setResult(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size={compact ? "icon" : "default"}
          className={compact ? "h-11 w-11" : ""}
          title="Importar proprietários de todos os imóveis vinculados"
          aria-label="Importar proprietários de todos os imóveis vinculados"
          disabled={disabled}
        >
          <Users aria-hidden />
          {!compact && "Importar proprietários"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-lg p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Importar proprietários</DialogTitle>
          <DialogDescription>
            A importação é global. Inclui todos os imóveis vinculados ao STAYO APP, em qualquer
            status, inclusive fora do piloto. A seleção e os filtros desta tela não limitam a lista.
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-md bg-muted p-3 text-sm">
          A prévia só consulta dados. Ao confirmar, o Admin cria os cadastros necessários e completa
          vínculos vazios, sem sobrescrever dados, ativar proprietários ou liberar acessos.
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div role="status" className="text-sm">
          {pending === "preview" && "Conferindo os imóveis vinculados…"}
          {pending === "confirm" && "Registrando os vínculos…"}
          {!pending && result && (
            <>
              <p className="font-semibold">
                {preview ? "Prévia da importação" : "Resultado da importação"} · Imóveis consultados
                ({result.linkedProperties})
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <dt>{preview ? "Cadastros previstos" : "Cadastros criados"}</dt>
                  <dd className="font-semibold">{result.created}</dd>
                </div>
                <div>
                  <dt>{preview ? "Vínculos previstos" : "Vínculos gravados"}</dt>
                  <dd className="font-semibold">{result.linked}</dd>
                </div>
                <div>
                  <dt>Sem alteração</dt>
                  <dd className="font-semibold">{result.unchanged}</dd>
                </div>
                <div>
                  <dt>Para revisão</dt>
                  <dd className="font-semibold">{result.review.length}</dd>
                </div>
              </dl>
              {preview && !result.linked && <p className="mt-2">Nenhum vínculo a gravar.</p>}
            </>
          )}
        </div>
        {!pending && result && result.eligible.length > 0 && (
          <details className="min-w-0 text-sm" open>
            <summary className="cursor-pointer font-medium">
              {preview ? "Fichas que serão atualizadas" : "Fichas atualizadas"}
            </summary>
            <p className="mt-1 break-words">{result.eligible.join(", ")}</p>
          </details>
        )}
        {!pending && result && result.review.length > 0 && (
          <details className="min-w-0 text-sm">
            <summary className="cursor-pointer font-medium">
              Revisar vínculos ({result.review.length})
            </summary>
            <ul className="mt-2 divide-y">
              {result.review.map((entry) => (
                <li key={entry.id} className="flex flex-wrap gap-2 py-2">
                  <Link
                    to="/implantacao/$id"
                    params={{ id: entry.id }}
                    search={{ secao: "proprietario" }}
                    className="admin-inline-link"
                  >
                    {entry.code}
                  </Link>
                  <span>{entry.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <DialogFooter className="gap-2 sm:space-x-0">
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={!!pending}>
              Fechar
            </Button>
          </DialogClose>
          {canConfirm && (
            <Button
              type="button"
              onClick={() => void run("confirm")}
              disabled={disabled || !!pending}
            >
              Confirmar importação
            </Button>
          )}
          <Button
            type="button"
            variant={canConfirm ? "outline" : "default"}
            onClick={() => void run("preview")}
            disabled={disabled || !!pending}
          >
            {result || error ? "Atualizar prévia" : "Gerar prévia"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
