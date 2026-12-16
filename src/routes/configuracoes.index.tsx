import { Link, createFileRoute } from "@tanstack/react-router";
import {
  Bell,
  ClipboardList,
  ChevronRight,
  DatabaseZap,
  HandCoins,
  Plug,
  Server,
  Smartphone,
  Users,
  Zap,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { useAuthSession } from "@/lib/auth/session";
import { blockedSectionFor } from "@/config/navigation";
import { AdminPageHeader } from "@/components/admin/AdminPrimitives";

/** `to` vem de dados de configuração, então usamos o Link com tipagem solta. */
const DynamicLink = Link as unknown as ComponentType<{
  to: string;
  className?: string;
  style?: React.CSSProperties;
  children?: ReactNode;
}>;

export const Route = createFileRoute("/configuracoes/")({
  head: () => ({
    meta: [
      { title: "Configurações — Stayo Admin" },
      { name: "description", content: "Seção Configurações do painel interno Stayo Admin." },
      { property: "og:title", content: "Configurações — Stayo Admin" },
      { property: "og:description", content: "Seção Configurações do painel interno Stayo Admin." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

interface SettingsLink {
  icon: ComponentType<{ size?: number; className?: string }>;
  to: string;
  title: string;
  description: string;
}

const demos: SettingsLink[] = [
  {
    icon: Users,
    to: "/configuracoes/equipe",
    title: "Equipe",
    description: "Usuários, papéis e escopos.",
  },
  {
    icon: Bell,
    to: "/configuracoes/alertas",
    title: "Alertas",
    description: "Regras de atenção para a equipe.",
  },
  {
    icon: Zap,
    to: "/configuracoes/automacoes",
    title: "Automações",
    description: "Mensagens e rotinas do STAYO APP.",
  },
  {
    icon: Smartphone,
    to: "/configuracoes/portal-staff",
    title: "Portal Staff",
    description: "Acesso da equipe de campo.",
  },
  {
    icon: ClipboardList,
    to: "/configuracoes/vistorias-prototipo",
    title: "Vistorias (protótipo)",
    description: "Modelos, ambientes e itens de vistoria — protótipo visual, sem persistência.",
  },
];

const links: SettingsLink[] = [
  {
    icon: Server,
    to: "/configuracoes/stayo-core",
    title: "Stayo Core",
    description: "Conexão e diagnóstico da API Central.",
  },
  {
    icon: Plug,
    to: "/configuracoes/integracoes",
    title: "Integrações e Pagar.me",
    description: "Configuração das cobranças e integrações com o STAYO APP.",
  },
  {
    icon: ClipboardList,
    to: "/configuracoes/auditoria",
    title: "Auditoria",
    description: "Histórico de ações sensíveis: implantações, propostas, convites, cobranças.",
  },
  {
    icon: HandCoins,
    to: "/configuracoes/comercial",
    title: "Condições comerciais",
    description:
      "Taxas e valores padrão (administração, limpeza, implantação) para novas propostas.",
  },
  {
    icon: ClipboardList,
    to: "/configuracoes/guias",
    title: "Catálogo de guias",
    description: "Recomendações reutilizáveis do Guia de Utensílios aplicadas às implantações.",
  },
  {
    icon: DatabaseZap,
    to: "/painel-migracao",
    title: "Migração de dados",
    description: "Conferência dos dados importados e complementos pendentes.",
  },
];

function SettingsPage() {
  const auth = useAuthSession();
  const role = auth.status === "not_required" ? "super_admin" : auth.profile?.role;
  function renderLinks(items: SettingsLink[]) {
    return (
      <div className="admin-panel divide-y divide-[var(--admin-border)]">
        {items
          .filter((item) => !blockedSectionFor(item.to, role))
          .map((item) => (
            <DynamicLink
              key={item.to}
              to={item.to}
              className="flex items-center gap-3 p-4 hover:bg-[var(--admin-surface-subtle)]"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--admin-info-soft)] text-[var(--admin-primary)]">
                <item.icon size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">{item.title}</h2>
                <p className="mt-0.5 text-xs text-[var(--admin-muted)]">{item.description}</p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-[var(--admin-muted)]" aria-hidden />
            </DynamicLink>
          ))}
      </div>
    );
  }
  return (
    <div className="max-w-4xl">
      <AdminPageHeader title="Configurações" />
      {renderLinks(links)}
      <details className="mt-5">
        <summary className="cursor-pointer py-3 text-sm font-medium text-[var(--admin-muted)]">
          Demonstrações sem efeito na operação
        </summary>
        {renderLinks(demos)}
      </details>
    </div>
  );
}
