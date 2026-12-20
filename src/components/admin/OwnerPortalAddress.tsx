import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, Copy, ExternalLink, MoreHorizontal, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ownerActionAccess } from "@/config/owner-actions";
import { isLocalAdminSandbox } from "@/lib/api/supabase-client";
import { useAuthSession } from "@/lib/auth/session";
import { formatBrasiliaDateTime } from "@/lib/local-date";
import { ownerPortalCode, ownerPortalUrl } from "@/lib/owner-portal-code";
import { manageOwnerLink } from "@/lib/portal-direct/manage.functions";
import type { OwnerRecord } from "@/types/admin";

type LinkState =
  | { status: "ready"; secret: string; expiresAt: string }
  | { status: "empty" | "denied" | "unavailable" };

async function requestLink(
  ownerId: string,
  action: "status" | "issue" | "revoke",
): Promise<LinkState> {
  if (isLocalAdminSandbox()) {
    return action === "revoke"
      ? { status: "empty" }
      : {
          status: "ready",
          secret: "a".repeat(64),
          expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
        };
  }
  try {
    const result = await manageOwnerLink({ data: { ownerId, action } });
    if (
      result.status === "ready" &&
      (!/^[0-9a-f]{64}$/.test(result.secret) || !(Date.parse(result.expiresAt) > Date.now()))
    )
      return { status: "unavailable" };
    return result;
  } catch {
    return { status: "unavailable" };
  }
}

export function OwnerPortalAddress({
  owner,
}: {
  owner: Pick<OwnerRecord, "id" | "lifecycleStatus" | "coreOwnerId">;
}) {
  const auth = useAuthSession();
  const allowed =
    isLocalAdminSandbox() ||
    (auth.status === "authenticated" &&
      !!auth.profile &&
      auth.session?.user.id === auth.profile.id &&
      ownerActionAccess(auth.profile).canManageOwner);
  // O cache contém apenas o código público. A credencial só existe no componente da sessão atual.
  const code = useQuery({
    queryKey: ["owner-portal-code", owner.id],
    queryFn: () => ownerPortalCode(owner.id),
    staleTime: Infinity,
    retry: false,
    enabled: typeof window !== "undefined",
  });

  if (code.isPending) return <p role="status">Preparando o endereço do portal…</p>;
  if (code.isError)
    return (
      <div role="alert" className="admin-panel flex flex-wrap items-center gap-3 p-4 text-sm">
        Não foi possível gerar o endereço deste cadastro.
        <Button variant="outline" onClick={() => void code.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  return (
    <section aria-label="Portal do proprietário" className="min-w-0 text-sm">
      {owner.lifecycleStatus === "inativo" ? (
        <p className="mt-2 text-sm text-[var(--admin-muted)]">
          Cadastro arquivado. O acesso por link está bloqueado.
        </p>
      ) : allowed ? (
        <LinkActions
          key={owner.id + ":" + auth.session?.user.id}
          ownerId={owner.id}
          code={code.data}
          canAssign={
            !owner.coreOwnerId &&
            !!auth.profile?.active &&
            ["admin", "super_admin"].includes(auth.profile.role)
          }
        />
      ) : (
        <p role="status" className="mt-2 text-sm text-[var(--admin-muted)]">
          {auth.status === "loading"
            ? "Conferindo permissões…"
            : "Seu perfil não pode gerenciar este link."}
        </p>
      )}
    </section>
  );
}

function LinkActions({
  ownerId,
  code,
  canAssign,
}: {
  ownerId: string;
  code: string;
  canAssign: boolean;
}) {
  const [expanded, expand] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState<LinkState | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const request = useRef<symbol | null>(null);
  const running = useRef(false);
  const base = ownerPortalUrl(code, window.location.origin) + "#";

  useEffect(() => {
    const read = async () => {
      if (running.current) return;
      const id = Symbol();
      request.current = id;
      const next = await requestLink(ownerId, "status");
      if (id === request.current) {
        setCopied(false);
        setLink(next);
      }
    };
    void read();
    const refresh = () => {
      if (document.hidden) expand(false);
      else if (!isLocalAdminSandbox()) void read();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current = null;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [ownerId]);

  async function perform(action: "copy" | "issue" | "revoke" | "retry") {
    if (running.current) return;
    running.current = true;
    const id = Symbol();
    request.current = id;
    setBusy(true);
    setCopied(false);
    try {
      let next = await requestLink(ownerId, action === "issue" ? "issue" : "status");
      if (request.current !== id) return;
      if (action === "revoke") {
        if (next.status === "ready" && link?.status === "ready" && next.secret === link.secret) {
          next = await requestLink(ownerId, "revoke");
          if (request.current !== id) return;
          if (next.status === "empty") toast.success("Link revogado.");
          else toast.error("Não foi possível confirmar a revogação.");
        } else toast.info("O link mudou. Confira a situação atual antes de revogar.");
      }
      setLink(next);
      if (action !== "copy") {
        expand(false);
        if (action === "issue" && next.status === "ready") toast.success("Link criado.");
        return;
      }
      if (next.status !== "ready") {
        if (next.status === "empty")
          toast.info("O link anterior perdeu a validade. Gere um novo para continuar.");
        return;
      }
      const url = base + next.secret;
      try {
        await navigator.clipboard.writeText(url);
        if (request.current !== id) return;
        setCopied(true);
        toast.success("Link do portal copiado.");
      } catch {
        expand(true);
        window.requestAnimationFrame(() => {
          if (request.current !== id) return;
          field.current?.focus();
          field.current?.select();
          toast.info("Copie o link completo no campo selecionado.");
        });
      }
    } finally {
      if (request.current === id) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  if (!link)
    return (
      <p role="status" className="mt-2 text-sm">
        Conferindo o link…
      </p>
    );
  if (link.status === "denied")
    return (
      <p role="alert" className="mt-2 text-sm">
        Seu perfil não pode gerenciar este link.
      </p>
    );
  if (link.status === "unavailable")
    return (
      <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        Não foi possível conferir o link agora.
        <Button
          variant="outline"
          type="button"
          disabled={busy}
          onClick={() => void perform("retry")}
        >
          Tentar novamente
        </Button>
      </div>
    );
  const ready = link.status === "ready";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {ready ? (
        <>
          <Button
            type="button"
            disabled={busy}
            className="rounded-lg bg-[#234d47] text-white hover:bg-[#183f3a]"
            onClick={() => {
              // A rota pública revalida o acesso no servidor antes de entregar a carteira.
              if (Date.parse(link.expiresAt) <= Date.now()) {
                void perform("retry");
                toast.info("O link venceu. Confira o acesso.");
                return;
              }
              window.open(base + link.secret, "_blank", "noopener,noreferrer");
            }}
          >
            <ExternalLink aria-hidden /> Abrir portal
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            title="Copiar link"
            aria-label="Copiar link"
            disabled={busy}
            onClick={() => void perform("copy")}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          </Button>
        </>
      ) : canAssign ? (
        <Button asChild>
          <Link to="/proprietarios/portal" search={{ vincular: code }}>
            <UserRoundPlus aria-hidden /> Vincular imóvel
          </Link>
        </Button>
      ) : null}
      <Popover open={expanded} onOpenChange={expand}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            title="Gerenciar link"
            aria-label={ready || canAssign ? "Gerenciar link" : "Portal do proprietário"}
            variant="outline"
            size={ready || canAssign ? "icon" : "default"}
          >
            <MoreHorizontal aria-hidden />
            {!ready && !canAssign && "Portal do proprietário"}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Acesso ao portal"
          className="max-w-[calc(100vw-2rem)] space-y-3 rounded-xl text-sm"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <p className="font-medium">
            Código de cadastro <span className="block font-mono">{code}</span>
          </p>
          {ready ? (
            <>
              <Input
                ref={field}
                aria-label="Link do portal"
                readOnly
                autoComplete="off"
                spellCheck={false}
                value={base + link.secret}
                onFocus={(event) => event.currentTarget.select()}
              />
              <p className="text-xs leading-5 text-[var(--admin-muted)]">
                Válido até {formatBrasiliaDateTime(link.expiresAt)}. Compartilhe apenas com o
                proprietário.
              </p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    disabled={busy}
                    className="px-0 text-destructive"
                  >
                    Revogar link
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Revogar o link do portal?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Todas as cópias deste link deixarão de funcionar para os imóveis deste
                      cadastro. Para voltar a compartilhar o portal, será necessário gerar outro
                      link.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      onClick={() => void perform("revoke")}
                    >
                      Confirmar revogação
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" disabled={busy}>
                  Gerar link de cadastro
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Gerar link de cadastro?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Este link dura 90 dias e usa os vínculos oficiais do cadastro.
                    {canAssign &&
                      " Se deseja liberar o calendário pelo ADM, cancele e use Vincular imóvel. Um link de cadastro ativo impede a vinculação manual."}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void perform("issue")}>
                    Gerar link
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
