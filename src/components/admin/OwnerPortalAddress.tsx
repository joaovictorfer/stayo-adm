import { useQuery } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Link2 } from "lucide-react";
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
  owner: Pick<OwnerRecord, "id" | "lifecycleStatus">;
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
    <section className="admin-panel min-w-0 p-4" aria-label="Endereço do portal">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--admin-primary)]">
          <Link2 size={18} aria-hidden /> Portal do proprietário
        </div>
        <span className="text-sm text-[var(--admin-muted)]">
          Código de cadastro{" "}
          <strong className="font-mono tracking-wide text-[var(--admin-text)]">{code.data}</strong>
        </span>
      </div>
      {owner.lifecycleStatus === "inativo" ? (
        <p className="mt-2 text-sm text-[var(--admin-muted)]">
          Cadastro arquivado. O acesso por link está bloqueado.
        </p>
      ) : allowed ? (
        <LinkActions
          key={owner.id + ":" + auth.session?.user.id}
          ownerId={owner.id}
          code={code.data}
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

function LinkActions({ ownerId, code }: { ownerId: string; code: string }) {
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
      if (document.visibilityState === "visible" && !isLocalAdminSandbox()) void read();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.current = null;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [ownerId]);

  async function perform(action: "copy" | "open" | "revoke" | "retry") {
    if (running.current) return;
    running.current = true;
    const id = Symbol();
    request.current = id;
    setBusy(true);
    setCopied(false);
    // O navegador pode bloquear uma aba criada depois do await no celular.
    let tab: Window | null = null;
    try {
      if (action === "open") {
        try {
          tab = window.open("about:blank", "_blank");
          if (tab) tab.opener = null;
        } catch {
          tab?.close();
          tab = null;
        }
      }
      const issue = link?.status === "empty" && (action === "copy" || action === "open");
      let next = await requestLink(ownerId, issue ? "issue" : "status");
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
      if (action === "revoke" || action === "retry") return;
      if (next.status !== "ready") {
        if (next.status === "empty")
          toast.info("O link anterior perdeu a validade. Gere um novo para continuar.");
        return;
      }
      const url = base + next.secret;
      if (action === "open") {
        if (tab && !tab.closed) tab.location.replace(url);
        else if (!tab) window.location.assign(url);
        tab = null;
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        if (request.current !== id) return;
        setCopied(true);
        toast.success("Link do portal copiado.");
      } catch {
        window.requestAnimationFrame(() => {
          if (request.current !== id) return;
          field.current?.focus();
          field.current?.select();
          toast.info("Copie o link completo no campo selecionado.");
        });
      }
    } finally {
      tab?.close();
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
  return (
    <>
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
        {link.status === "ready" ? (
          <Input
            ref={field}
            aria-label="Link do portal"
            readOnly
            autoComplete="off"
            spellCheck={false}
            value={base + link.secret}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 basis-full bg-[var(--admin-surface-subtle)] text-sm sm:flex-1"
          />
        ) : (
          <p className="basis-full text-sm text-[var(--admin-muted)] sm:flex-1">
            Ao copiar ou abrir, você gera um link válido por 90 dias.
          </p>
        )}
        <Button
          className="flex-1 sm:flex-none"
          type="button"
          disabled={busy}
          onClick={() => void perform("copy")}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} Copiar link
        </Button>
        <Button
          variant="outline"
          type="button"
          disabled={busy}
          onClick={() => void perform("open")}
        >
          <ExternalLink aria-hidden /> Abrir
        </Button>
      </div>
      <p className="mt-2 text-xs leading-5 text-[var(--admin-muted)]">
        Acesso direto, sem login. O CPF só é solicitado para baixar relatórios. Compartilhe apenas
        com o proprietário.
      </p>
      {link.status === "ready" && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-[var(--admin-muted)]">
          <span>Válido até {formatBrasiliaDateTime(link.expiresAt)}.</span>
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
                  Todas as cópias deste link deixarão de funcionar para os imóveis deste cadastro.
                  Para voltar a compartilhar o portal, será necessário gerar outro link.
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
        </div>
      )}
    </>
  );
}
