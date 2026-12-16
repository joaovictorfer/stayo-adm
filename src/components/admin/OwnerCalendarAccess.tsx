import { useEffect, useRef, useState } from "react";
import { Copy, Link2, Unlink } from "lucide-react";
import { useAuthSession } from "@/lib/auth/session";
import {
  changeCalendarAccess,
  type ManagementResult,
} from "@/lib/owner-calendar/management.functions";
import type { OwnerRecord } from "@/types/admin";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminSection } from "./AdminPrimitives";

type Owner = Pick<OwnerRecord, "id" | "name" | "lifecycleStatus" | "coreOwnerId">;
type Action = "issue" | "revoke";

export function OwnerCalendarAccess({ owner, blocker }: { owner: Owner; blocker: string | null }) {
  const { profile, status } = useAuthSession();
  if (
    status !== "authenticated" ||
    !profile?.active ||
    (profile.role !== "super_admin" && profile.role !== "admin")
  )
    return null;

  const canIssue = blocker === null && owner.lifecycleStatus === "ativo" && !!owner.coreOwnerId;
  // Troca de pessoa ou operador desmonta o diálogo e descarta qualquer segredo.
  return (
    <AccessActions
      key={[profile.id, owner.id, owner.coreOwnerId].join(":")}
      owner={owner}
      canIssue={canIssue}
      blocker={blocker}
    />
  );
}

function AccessActions({
  owner,
  canIssue,
  blocker,
}: {
  owner: Owner;
  canIssue: boolean;
  blocker: string | null;
}) {
  const [action, setAction] = useState<Action | null>(null);
  return (
    <AdminSection
      title="Calendário dos imóveis"
      description="Um link pessoal para consultar a ocupação de todos os imóveis autorizados. Sem dados de hóspedes ou valores."
    >
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!canIssue} onClick={() => setAction("issue")}>
          <Link2 /> Gerar novo link
        </Button>
        <Button type="button" variant="outline" onClick={() => setAction("revoke")}>
          <Unlink /> Revogar acesso
        </Button>
      </div>
      {!canIssue && (
        <p className="mt-2 text-xs text-muted-foreground">
          {blocker ?? "Para gerar o link, confirme o cadastro ativo e os vínculos dos imóveis."}
        </p>
      )}
      {action && (action === "revoke" || canIssue) && (
        <AccessDialog action={action} owner={owner} close={() => setAction(null)} />
      )}
    </AdminSection>
  );
}

const messages = {
  disabled: "A gestão do calendário ainda não está habilitada.",
  scope:
    "Confira o titular, os participantes e o vínculo oficial de cada imóvel antes de gerar o link.",
  forbidden: "Acesso restrito à administração. Confira sua sessão.",
  unavailable: "Não foi possível confirmar a operação. Confira o acesso antes de tentar novamente.",
};

function AccessDialog({
  owner,
  action,
  close,
}: {
  owner: Owner;
  action: Action;
  close: () => void;
}) {
  const issue = action === "issue";
  const [ttlHours, setTtlHours] = useState(720);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ManagementResult | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!result?.ok || result.action !== "issue") return;
    function hide() {
      if (document.hidden) close();
    }
    hide();
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
    };
  }, [result, close]);

  async function applyChange() {
    if (pending.current || result?.ok) return;
    const data =
      action === "revoke"
        ? { ownerId: owner.id, action }
        : owner.coreOwnerId
          ? { ownerId: owner.id, action, ttlHours, expectedSubject: owner.coreOwnerId }
          : null;
    if (!data) {
      setResult({ ok: false, code: "scope" });
      return;
    }
    pending.current = true;
    setResult(null);
    setBusy(true);
    try {
      // Segredo apenas no diálogo. Não usar cache de mutações ou armazenamento local.
      setResult(await changeCalendarAccess({ data }));
    } catch {
      setResult({ ok: false, code: "unavailable" });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function copy() {
    if (!result?.ok || result.action !== "issue") return;
    try {
      await navigator.clipboard.writeText(result.url);
      setCopyStatus("Link copiado.");
    } catch {
      setCopyStatus("Selecione e copie o link manualmente.");
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg">
        <DialogHeader>
          <DialogTitle>{issue ? "Link do calendário" : "Revogar acesso ao calendário"}</DialogTitle>
          <DialogDescription className="break-words">Proprietário · {owner.name}</DialogDescription>
        </DialogHeader>
        {result?.ok ? (
          <>
            {result.action === "issue" ? (
              <div className="min-w-0 space-y-3 text-sm">
                <p>
                  Copie agora. O link só aparece nesta janela e desaparece ao sair da aba. Nenhuma
                  mensagem foi enviada.
                </p>
                <textarea
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Link pessoal"
                  className="w-full resize-none break-all rounded-md border p-2 text-xs"
                  rows={3}
                  readOnly
                  value={result.url}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <p>
                  Válido até{" "}
                  {new Date(result.expiresAt).toLocaleString("pt-BR", {
                    dateStyle: "short",
                    timeStyle: "short",
                    timeZone: "America/Sao_Paulo",
                  })}{" "}
                  (Brasília).
                </p>
                <p role="status">{copyStatus}</p>
              </div>
            ) : (
              <p role="status">Revogação confirmada para o calendário deste proprietário.</p>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Fechar
              </Button>
              {issue && (
                <Button type="button" onClick={copy}>
                  <Copy /> Copiar link
                </Button>
              )}
            </DialogFooter>
          </>
        ) : (
          <>
            <p className="text-sm">
              {issue
                ? "Quem tiver o link poderá consultar a carteira. Gerar um novo link invalida o anterior e encerra todas as sessões do calendário deste proprietário."
                : "O link e todas as sessões do calendário deste proprietário serão encerrados agora. Os convites de implantação e os demais links permanecem como estão."}
            </p>
            {issue && (
              <label className="flex items-center justify-between gap-2 text-sm">
                Validade
                <select
                  className="rounded-md border bg-background px-3 py-2"
                  value={ttlHours}
                  disabled={busy}
                  onChange={(e) => setTtlHours(Number(e.target.value))}
                >
                  <option value={1}>1 hora</option>
                  <option value={24}>24 horas</option>
                  <option value={168}>7 dias</option>
                  <option value={720}>30 dias</option>
                  <option value={2160}>90 dias</option>
                </select>
              </label>
            )}
            {result && (
              <p role="alert" className="text-sm text-destructive">
                {messages[result.code]}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant={issue ? "default" : "destructive"}
                disabled={busy}
                onClick={applyChange}
              >
                {busy ? "Aguarde…" : issue ? "Confirmar e gerar" : "Confirmar revogação"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
