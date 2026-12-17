import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  type ErrorComponentProps,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { AdminShell } from "../components/layout/AdminShell";
import { Toaster } from "../components/ui/sonner";
import { AuthSessionProvider, signOut, useAuthSession } from "../lib/auth/session";
import { activeRoutePath, canAccessModule, routeArea } from "../config/navigation";
import { Button } from "../components/ui/button";
import { toast } from "sonner";
import { reportLovableError } from "../lib/lovable-error-reporting";

function usePageArea() {
  return useRouterState({ select: (s) => routeArea(s.location.pathname) });
}

function NotFoundComponent() {
  const area = usePageArea();
  const external = area === "portal" || area === "public";
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {external
            ? "Confira o link recebido. Se precisar, solicite um novo acesso à equipe Stayo."
            : "Confira o endereço ou volte ao início para localizar a página."}
        </p>
        {area !== "public" && (
          <div className="mt-6">
            <Link
              to={area === "portal" ? "/portal/login" : "/"}
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {area === "portal" ? "Ir para o portal" : "Voltar ao início"}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const area = usePageArea();
  const router = useRouter();
  useEffect(() => {
    reportLovableError(new Error("Falha ao carregar a página"), {
      boundary: "tanstack_root_error_component",
      route: area,
    });
  }, [area, error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Não foi possível carregar a página
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Tente novamente. Se o problema continuar, fale com a equipe Stayo.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tentar novamente
          </button>
          {area !== "public" && (
            <a
              href={area === "portal" ? "/portal/login" : "/"}
              className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              {area === "portal" ? "Ir para o portal" : "Voltar ao início"}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Stayo Admin" },
      { name: "description", content: "Painel administrativo interno da operação Stayo." },
      { property: "og:title", content: "Stayo Admin" },
      { property: "og:description", content: "Painel administrativo interno da operação Stayo." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap",
      },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        {/* O fragmento nunca entra na URL HTTP, no roteador ou na telemetria da aplicação. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){if(!/^\\/portal\\/[a-z0-9]{16}\\/?$/i.test(location.pathname)||!location.hash)return;var v=location.hash.slice(1);history.replaceState(history.state,"",location.pathname);window.addEventListener("stayo-direct-once",function(e){if(typeof e.detail==="function")e.detail(v);v=""},{once:true})})();`,
          }}
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Toaster position="top-center" richColors closeButton />
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const direct = useRouterState({
    select: (s) => s.matches.some((m) => m.routeId === "/portal/$codigo"),
  });
  if (direct) return <Outlet />;
  return (
    <QueryClientProvider client={queryClient}>
      <AuthSessionProvider>
        <RootContent />
      </AuthSessionProvider>
    </QueryClientProvider>
  );
}

function RootContent() {
  const area = useRouterState({ select: (s) => routeArea(activeRoutePath(s)) });
  const auth = useAuthSession();
  const navigate = useNavigate();
  const isPublic = area === "login" || area === "portal" || area === "public";

  useEffect(() => {
    if (!isPublic && auth.status === "unauthenticated") {
      void navigate({ to: "/login", replace: true });
    }
  }, [auth.status, isPublic, navigate]);

  if (isPublic) return <Outlet />;
  if (auth.status === "loading" || auth.status === "unauthenticated") {
    return (
      <div
        role="status"
        className="flex min-h-screen flex-col gap-4 items-center justify-center text-sm text-muted-foreground"
      >
        Conferindo acesso…
        <a className="underline" href="">
          Recarregar página
        </a>
      </div>
    );
  }

  if (auth.status !== "authenticated" && auth.status !== "not_required") {
    const message = {
      error: "Não foi possível conferir seu acesso. Verifique a conexão e tente novamente.",
      inactive: "Seu perfil está inativo. Entre em contato com um administrador da Stayo.",
      missing_profile: "Sua conta não tem um perfil da equipe. Solicite acesso a um administrador.",
      not_configured: "O serviço de acesso está desconectado. Fale com a equipe Stayo.",
    }[auth.status];
    return (
      <div className="grid min-h-screen place-items-center bg-background p-4">
        <div role="alert" className="max-w-sm rounded-xl border bg-card p-6 text-center text-sm">
          <h1 className="mb-2 text-lg font-semibold">Acesso ao painel</h1>
          <p>{message}</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button onClick={() => window.location.reload()}>Tentar novamente</Button>
            {auth.session && (
              <Button
                variant="outline"
                onClick={() =>
                  void signOut().catch(() => toast.error("Não foi possível sair. Tente novamente."))
                }
              >
                Sair
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
  // A prévia por ID é interna, embora reutilize o layout do portal.
  if (area === "preview") {
    if (auth.status === "authenticated" && !canAccessModule("implementation", auth.profile?.role))
      return (
        <p role="alert" className="p-6 text-center">
          Seu perfil não permite abrir esta prévia.{" "}
          <Link to="/" className="underline">
            Voltar ao início
          </Link>
        </p>
      );
    return <Outlet />;
  }
  return (
    <AdminShell>
      <Outlet />
    </AdminShell>
  );
}
