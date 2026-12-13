import { Link, createFileRoute } from "@tanstack/react-router";
import {
  Bell,
  ClipboardList,
  CreditCard,
  DatabaseZap,
  HandCoins,
  Plug,
  Server,
  Smartphone,
  Users,
  Zap,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";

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

const surface = { backgroundColor: "var(--stayo-surface)", borderColor: "var(--stayo-border)" };

interface SettingsLink {
  icon: ComponentType<{ size?: number; className?: string }>;
  to: string;
  title: string;
  description: string;
}

const links: SettingsLink[] = [
  {
    icon: CreditCard,
    to: "/configuracoes/integracoes",
    title: "Pagar.me",
    description: "Chave de teste, conexão segura e configuração das cobranças.",
  },
  {
    icon: Users,
    to: "/configuracoes/equipe",
    title: "Equipe",
    description: "Usuários, papéis e escopos (demonstração).",
  },
  {
    icon: Bell,
    to: "/configuracoes/alertas",
    title: "Alertas",
    description: "Regras de atenção para a equipe (demonstração).",
  },
  {
    icon: Zap,
    to: "/configuracoes/automacoes",
    title: "Automações",
    description: "Mensagens e rotinas do STAYO APP (demonstração).",
  },
  {
    icon: Smartphone,
    to: "/configuracoes/portal-staff",
    title: "Portal Staff",
    description: "Acesso da equipe de campo (demonstração).",
  },
  {
    icon: Server,
    to: "/configuracoes/stayo-core",
    title: "Stayo Core",
    description: "Status da API, aplicativos, scopes, webhooks e logs.",
  },
  {
    icon: Plug,
    to: "/configuracoes/integracoes",
    title: "Integrações",
    description: "Pagar.me e referência das integrações externas do STAYO.APP.",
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
    icon: ClipboardList,
    to: "/configuracoes/vistorias-prototipo",
    title: "Vistorias (protótipo)",
    description: "Modelos, ambientes e itens de vistoria — protótipo visual, sem persistência.",
  },
  {
    icon: DatabaseZap,
    to: "/configuracoes/migracao",
    title: "Migração de dados",
    description: "Mapa de todo dado hoje em localStorage e o status da migração para o Supabase.",
  },
];

function SettingsPage() {
  return (
    <>
      <AdminPageHeader
        eyebrow="Sistema"
        title="Configurações"
        description="Integrações, equipe, regras e dados do Admin."
      />
      <div className="mt-5" />
      <div className="grid gap-3 sm:grid-cols-2">
        {links.map((l) => (
          <DynamicLink
            key={l.title}
            to={l.to}
            className="admin-panel flex items-start gap-3 p-4 transition hover:-translate-y-0.5"
            style={{ ...surface, color: "var(--stayo-ink)" }}
          >
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: "var(--stayo-forest-soft)", color: "var(--stayo-forest)" }}
            >
              <l.icon size={18} />
            </span>
            <div>
              <p style={{ fontFamily: "var(--stayo-font-display)" }}>{l.title}</p>
              <p className="mt-1 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
                {l.description}
              </p>
            </div>
          </DynamicLink>
        ))}
      </div>
    </>
  );
}
