import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, LockKeyhole, RotateCw } from "lucide-react";
import { PortalShell } from "@/components/portal/PortalExperience";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/lib/auth/session";
import { isOwnerPortalCode } from "@/lib/owner-portal-code";
import { checkOwnerPortalEntry } from "@/lib/owner-portal-entry.functions";

export const Route = createFileRoute("/portal/$codigo")({
  head: () => ({
    meta: [
      { title: "Portal do proprietário — Stayo" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: OwnerEntry,
});

function OwnerEntry() {
  const { codigo } = Route.useParams();
  const code = /^[0-9a-z]{16}$/i.test(codigo) ? codigo.toUpperCase() : "";
  return (
    <PortalShell width="compact" footer="Stayo · Sinta-se em casa.">
      <div className="space-y-5 p-6 sm:p-8">
        <div className="grid size-11 place-items-center rounded-xl bg-[var(--portal-gold-soft)] text-[var(--portal-gold)]">
          <LockKeyhole size={21} aria-hidden />
        </div>
        {isOwnerPortalCode(code) ? (
          <AccountEntry code={code} key={code} />
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-[var(--portal-navy)]">Endereço inválido</h1>
            <p>Confira se copiou o link completo ou peça o endereço à equipe Stayo.</p>
          </>
        )}
      </div>
    </PortalShell>
  );
}

function AccountEntry({ code }: { code: string }) {
  const auth = useAuthSession();
  const userId = auth.session?.user.id;
  // O endereço não busca a ficha. Somente uma sessão já autenticada pode
  // conferir se o código corresponde ao seu próprio cadastro.
  const check = useQuery({
    queryKey: ["owner-portal-entry", userId, code],
    enabled: !!userId,
    queryFn: () => checkOwnerPortalEntry({ data: { code } }),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const loading = auth.status === "loading" || (userId && check.isFetching);
  const unavailable =
    auth.status === "not_configured" ||
    (!userId && auth.status === "error") ||
    check.isError ||
    check.data?.status === "unavailable";
  const allowed = userId && check.data?.status === "ok";
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight text-[var(--portal-navy)]">
        Seu portal Stayo
      </h1>
      <div className="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-surface-soft)] px-4 py-3">
        <p className="text-sm text-[var(--portal-muted)]">Código de cadastro</p>
        <p className="select-all font-mono text-lg font-semibold tracking-wide text-[var(--portal-navy)]">
          {code}
        </p>
      </div>
      {loading ? (
        <p role="status">Conferindo seu acesso…</p>
      ) : unavailable ? (
        <>
          <p role="alert">
            Não foi possível conferir o acesso agora. Tente novamente em instantes.
          </p>
          <Button
            variant="outline"
            onClick={() => (userId ? void check.refetch() : window.location.reload())}
          >
            <RotateCw aria-hidden /> Tentar novamente
          </Button>
        </>
      ) : allowed ? (
        <>
          <p>Seu cadastro foi confirmado. Consulte os imóveis liberados para a sua conta.</p>
          <Button asChild className="w-full rounded-full">
            <Link to="/portal/inicio">
              Acessar meu portal <ArrowRight aria-hidden />
            </Link>
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm leading-6 text-[var(--portal-ink)]">
            {userId
              ? "A conta conectada não tem acesso a este endereço. Confira o link ou entre com a conta do proprietário."
              : "Guarde este endereço. Você poderá acompanhar todos os seus imóveis por aqui."}
          </p>
          <Button asChild className="h-11 w-full rounded-full">
            <Link to="/portal/login" search={{ returnTo: "/portal/" + code }}>
              {userId ? "Entrar com outra conta" : "Entrar com minha conta"}{" "}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
          <div className="border-t border-[var(--portal-border)] pt-4 text-sm leading-6">
            <h2 className="font-semibold text-[var(--portal-navy)]">Primeiro acesso?</h2>
            <p>
              Use o convite da Stayo para criar sua senha. Se ainda não recebeu o convite, informe
              seu código de cadastro à equipe.
            </p>
          </div>
        </>
      )}
    </>
  );
}
