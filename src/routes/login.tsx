import { StayoLogo } from "@/components/brand/StayoLogo";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { adminApi } from "../lib/api/queries";
import { isSupabaseConfigured } from "../lib/api/supabase-client";
import { canBootstrapAdmin, signInWithPassword, signUp, useAuthSession } from "../lib/auth/session";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [{ title: "Entrar — Stayo Admin" }],
  }),
  component: LoginPage,
});

const surface = { backgroundColor: "var(--stayo-surface)", borderColor: "var(--stayo-border)" };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-screen items-center justify-center px-4"
      style={{
        backgroundColor: "var(--stayo-bg)",
        color: "var(--stayo-ink)",
        fontFamily: "var(--stayo-font-ui)",
      }}
    >
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2">
          <StayoLogo className="h-auto w-36" />
          <span
            className="text-xs uppercase tracking-[0.18em]"
            style={{ color: "var(--stayo-ink-muted)" }}
          >
            Painel administrativo
          </span>
        </div>
        <div className="rounded-[var(--radius-card)] border p-6" style={surface}>
          {children}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  type = "text",
  value,
  onChange,
}: {
  label: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
        {label}
      </span>
      <input
        type={type}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-[var(--radius-control)] border px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--stayo-forest)]"
        style={{ ...surface, color: "var(--stayo-ink)" }}
      />
    </label>
  );
}

function LoginPage() {
  const navigate = useNavigate();
  const auth = useAuthSession();
  // Sem hidratação o envio nativo apenas recarrega o formulário.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const bootstrap = useQuery({
    queryKey: ["admin-bootstrap"],
    queryFn: canBootstrapAdmin,
    enabled: auth.status === "unauthenticated",
    retry: false,
    gcTime: 0,
  });
  const canCreate =
    auth.status === "unauthenticated" && bootstrap.isSuccess && bootstrap.data === true;
  const [creating, setCreating] = useState(false);
  const mode = canCreate && creating ? "signup" : "login";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [bootstrapMessage, setBootstrapMessage] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: () => signInWithPassword(email, password),
    onSuccess: async (session) => {
      try {
        await adminApi.audit.log({
          actorId: session.user.id,
          event: "auth.login",
          entityType: "admin_profile",
          entityId: session.user.id,
          metadata: {},
        });
      } catch {
        toast.warning("Não foi possível confirmar o registro de entrada.");
      }
      void navigate({ to: "/", replace: true });
    },
  });

  const signup = useMutation({
    mutationFn: () => signUp(email, password, fullName),
    onSuccess: ({ session, bootstrapped }) => {
      setCreating(false);
      setPassword("");
      if (bootstrapped && session) {
        // A notificação de entrada pode ter chegado antes da criação do perfil inicial.
        window.location.replace("/");
        return;
      }
      setBootstrapMessage(
        session
          ? "Sua conta precisa ser liberada antes de acessar o painel."
          : "Confira seu e-mail para confirmar o cadastro. O acesso depende da liberação do perfil.",
      );
    },
    onError: () => {
      void bootstrap.refetch();
    },
  });

  if (!isSupabaseConfigured()) {
    return (
      <Shell>
        <h1 className="text-lg" style={{ fontFamily: "var(--stayo-font-display)" }}>
          Autenticação não configurada
        </h1>
        <p className="mt-2 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          O serviço de acesso está desconectado. Fale com a equipe responsável pelo painel.
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="mb-1 text-lg" style={{ fontFamily: "var(--stayo-font-display)" }}>
        {mode === "login" ? "Entrar" : "Criar o primeiro acesso"}
      </h1>
      <p className="mb-4 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
        {mode === "login"
          ? "Acesso restrito ao time interno Stayo."
          : "Só funciona se ainda não existir nenhum administrador cadastrado."}
      </p>

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (login.isPending || signup.isPending) return;
          if (mode === "login") login.mutate();
          else signup.mutate();
        }}
      >
        {mode === "signup" && (
          <Field label="Nome completo" value={fullName} onChange={setFullName} />
        )}
        <fieldset disabled={!ready} className="grid min-w-0 gap-3">
          <Field label="E-mail" type="email" value={email} onChange={setEmail} />
          <Field label="Senha" type="password" value={password} onChange={setPassword} />
        </fieldset>
        {!ready && (
          <p role="status" className="text-xs">
            Preparando acesso… Se demorar,{" "}
            <a href="/login" className="underline">
              recarregue a página
            </a>
            .
          </p>
        )}
        {(login.isError || signup.isError) && (
          <p className="text-sm" style={{ color: "var(--stayo-danger)" }} role="alert">
            {login.isError
              ? "Não foi possível entrar. Confira o e-mail e a senha e tente novamente."
              : "Não foi possível criar a conta. Confira se o primeiro acesso continua disponível."}
          </p>
        )}
        {bootstrapMessage && (
          <p className="text-sm" style={{ color: "var(--stayo-warning)" }} role="status">
            {bootstrapMessage}
          </p>
        )}

        <button
          type="submit"
          disabled={!ready || login.isPending || signup.isPending}
          className="mt-1 min-h-11 rounded-[var(--radius-control)] px-4 py-2.5 text-sm disabled:opacity-60"
          style={{ backgroundColor: "var(--stayo-forest)", color: "#fdfdfb" }}
        >
          {mode === "login"
            ? login.isPending
              ? "Entrando..."
              : "Entrar"
            : signup.isPending
              ? "Criando..."
              : "Criar conta"}
        </button>
      </form>

      {canCreate && (
        <button
          type="button"
          disabled={!ready || login.isPending || signup.isPending}
          onClick={() => {
            login.reset();
            signup.reset();
            setCreating(!creating);
            setBootstrapMessage(null);
          }}
          className="mt-4 text-xs underline"
          style={{ color: "var(--stayo-ink-muted)" }}
        >
          {mode === "login"
            ? "Primeiro acesso? Criar o administrador inicial"
            : "Já tenho uma conta"}
        </button>
      )}
    </Shell>
  );
}
