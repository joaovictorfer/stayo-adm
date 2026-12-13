/**
 * Mapa de navegação do Stayo Admin.
 *
 * `roles` é só o placeholder de RBAC (handoff seção 42) — a permissão
 * REAL sempre vive no backend/RLS do Core, nunca só aqui. Esconder um
 * item de menu não é controle de acesso.
 */

export type StayoRole =
  "super_admin" | "admin" | "operations" | "commercial" | "finance" | "viewer";

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: string; // nome do ícone Tabler, ex: "home", "building"
  roles: StayoRole[];
  children?: NavItem[];
}

export interface NavGroup {
  id: string;
  label: string;
  itemIds: string[];
}

export const navigation: NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    path: "/",
    icon: "layout-dashboard",
    roles: ["super_admin", "admin", "operations", "commercial", "finance", "viewer"],
  },
  {
    id: "properties",
    label: "Imóveis",
    path: "/imoveis",
    icon: "building",
    roles: ["super_admin", "admin", "operations", "viewer"],
  },
  {
    id: "condominiums",
    label: "Condomínios",
    path: "/condominios",
    icon: "building-community",
    roles: ["super_admin", "admin", "operations", "viewer"],
  },
  {
    id: "reservations",
    label: "Reservas",
    path: "/reservas",
    icon: "calendar",
    roles: ["super_admin", "admin", "operations"],
  },
  {
    id: "guests",
    label: "Hóspedes",
    path: "/hospedes",
    icon: "users",
    roles: ["super_admin", "admin", "operations"],
  },
  {
    id: "implementation",
    label: "Apartamentos",
    path: "/implantacao",
    icon: "clipboard-list",
    roles: ["super_admin", "admin", "operations", "commercial"],
    children: [
      {
        id: "implementation-list",
        label: "Operação e implantação",
        path: "/implantacao",
        icon: "list",
        roles: ["super_admin", "admin", "operations", "commercial"],
      },
      {
        id: "implementation-templates",
        label: "Templates",
        path: "/implantacao/templates",
        icon: "template",
        roles: ["super_admin", "admin"],
      },
      {
        id: "implementation-proposals",
        label: "Propostas",
        path: "/implantacao/propostas",
        icon: "file-invoice",
        roles: ["super_admin", "admin", "commercial"],
      },
      {
        id: "implementation-inventory",
        label: "Inventário e estoque",
        path: "/implantacao/inventario",
        icon: "box",
        roles: ["super_admin", "admin", "operations", "commercial"],
      },
      {
        id: "implementation-suppliers",
        label: "Fornecedores",
        path: "/implantacao/fornecedores",
        icon: "truck",
        roles: ["super_admin", "admin", "operations", "commercial"],
      },
    ],
  },
  {
    id: "inspections",
    label: "Vistorias",
    path: "/vistorias",
    icon: "checklist",
    roles: ["super_admin", "admin", "operations"],
  },
  {
    id: "operations",
    label: "Operação",
    path: "/operacao",
    icon: "settings-automation",
    roles: ["super_admin", "admin", "operations"],
    children: [
      {
        id: "operations-overview",
        label: "Central operacional",
        path: "/operacao",
        icon: "list",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-agenda",
        label: "Agenda",
        path: "/operacao/agenda",
        icon: "calendar",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-cleaning",
        label: "Limpeza dos imóveis",
        path: "/operacao/limpeza",
        icon: "checklist",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-tasks",
        label: "Tarefas",
        path: "/operacao/tarefas",
        icon: "checklist",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-rules",
        label: "Regras e checklists",
        path: "/operacao/regras",
        icon: "checklist",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-team",
        label: "Equipe e Meu Dia",
        path: "/operacao/equipe",
        icon: "users",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-costs",
        label: "Custos",
        path: "/operacao/custos",
        icon: "currency-dollar",
        roles: ["super_admin", "admin", "operations", "finance"],
      },
      {
        id: "operations-maintenance",
        label: "Manutenção",
        path: "/operacao/manutencao",
        icon: "tool",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-inspections",
        label: "Vistorias",
        path: "/vistorias",
        icon: "checklist",
        roles: ["super_admin", "admin", "operations"],
      },
    ],
  },
  {
    id: "providers",
    label: "Prestadores",
    path: "/prestadores",
    icon: "user-check",
    roles: ["super_admin", "admin", "operations", "finance"],
  },
  {
    id: "messages",
    label: "Mensagens",
    path: "/mensagens",
    icon: "message-circle",
    roles: ["super_admin", "admin", "operations"],
  },
  {
    id: "owners",
    label: "Proprietários",
    path: "/proprietarios",
    icon: "user-star",
    roles: ["super_admin", "admin", "commercial"],
    children: [
      {
        id: "owners-list",
        label: "Proprietários",
        path: "/proprietarios",
        icon: "users",
        roles: ["super_admin", "admin", "commercial"],
      },
      {
        id: "owners-submissions",
        label: "Cadastros enviados",
        path: "/proprietarios/cadastros",
        icon: "file-text",
        roles: ["super_admin", "admin", "commercial"],
      },
    ],
  },
  {
    id: "contracts",
    label: "Contratos",
    path: "/contratos",
    icon: "file-text",
    roles: ["super_admin", "admin", "commercial"],
  },
  {
    id: "products",
    label: "Produtos / Serviços",
    path: "/produtos",
    icon: "shopping-bag",
    roles: ["super_admin", "admin", "commercial"],
  },
  {
    id: "financial",
    label: "Financeiro",
    path: "/financeiro",
    icon: "currency-dollar",
    roles: ["super_admin", "finance"],
    children: [
      {
        id: "financial-overview",
        label: "Visão geral",
        path: "/financeiro",
        icon: "list",
        roles: ["super_admin", "finance"],
      },
      {
        id: "financial-charges",
        label: "Cobranças",
        path: "/financeiro/cobrancas",
        icon: "file-invoice",
        roles: ["super_admin", "finance"],
      },
      {
        id: "financial-payout-report",
        label: "Relatório de repasse",
        path: "/financeiro/repasses",
        icon: "file-text",
        roles: ["super_admin", "finance"],
      },
    ],
  },
  { id: "bi", label: "BI", path: "/bi", icon: "chart-bar", roles: ["super_admin", "admin"] },
  {
    id: "settings",
    label: "Configurações",
    path: "/configuracoes",
    icon: "settings",
    roles: ["super_admin", "admin"],
    children: [
      {
        id: "settings-core",
        label: "Stayo Core",
        path: "/configuracoes/stayo-core",
        icon: "server-2",
        roles: ["super_admin"],
      },
      {
        id: "settings-integrations",
        label: "Integrações",
        path: "/configuracoes/integracoes",
        icon: "plug",
        roles: ["super_admin", "admin"],
      },
    ],
  },
];

/** Agrupamento puramente visual. Rotas e permissões continuam definidas nos itens acima. */
export const navigationGroups: NavGroup[] = [
  { id: "overview", label: "Visão geral", itemIds: ["dashboard"] },
  { id: "portfolio", label: "Portfólio", itemIds: ["properties", "owners", "condominiums"] },
  { id: "commercial", label: "Comercial", itemIds: ["implementation", "contracts"] },
  {
    id: "operations",
    label: "Operação",
    itemIds: ["operations", "reservations", "guests", "providers"],
  },
  { id: "intelligence", label: "Inteligência", itemIds: ["messages", "products", "bi"] },
  { id: "management", label: "Gestão", itemIds: ["financial"] },
  { id: "system", label: "Sistema", itemIds: ["settings"] },
];

type Role = string | null | undefined;
const modules = navigation.flatMap((item) => [item, ...(item.children ?? [])]);

/** Um submenu autorizado mantém seu grupo visível, sem abrir a rota pai. */
export function canSeeNav(item: NavItem, role: Role): boolean {
  return (
    !!role &&
    (item.roles.includes(role as StayoRole) || !!item.children?.some((c) => canSeeNav(c, role)))
  );
}

export function canAccessModule(id: string, role: Role): boolean {
  return !!role && !!modules.find((item) => item.id === id)?.roles.includes(role as StayoRole);
}

export function moduleForPath(pathname: string): NavItem | null {
  const path = pathname.toLowerCase().replace(/\/+$/, "") || "/";
  let best: NavItem | null = null;
  for (const item of modules) {
    if (path !== item.path && !path.startsWith(item.path + "/")) continue;
    if (!best || item.path.length > best.path.length) best = item;
  }
  return best;
}

export function blockedSectionFor(pathname: string, role: Role): NavItem | null {
  const section = moduleForPath(pathname);
  return section && !canAccessModule(section.id, role) ? section : null;
}

/** A busca só lista destinos do menu. Não faz consultas a dados de clientes. */
export function searchableModules(role: Role) {
  const paths = new Set<string>();
  return navigation.flatMap((parent) => {
    const entries = parent.children?.some((child) => child.path === parent.path)
      ? parent.children
      : [parent, ...(parent.children ?? [])];
    return entries.flatMap((entry) => {
      if (!canAccessModule(entry.id, role) || paths.has(entry.path)) return [];
      paths.add(entry.path);
      const group = parent.children && entry.label !== parent.label ? parent.label : null;
      return [{ ...entry, group }];
    });
  });
}

export function routeArea(pathname: string) {
  const path = pathname.toLowerCase().replace(/\/+$/, "");
  if (path === "/login") return "login";
  if (path === "/portal/previa" || path.startsWith("/portal/previa/")) return "preview";
  if (path === "/portal" || path.startsWith("/portal/")) return "portal";
  if (
    path.startsWith("/cobranca/") ||
    path.startsWith("/vistoria-implantacao/") ||
    path.startsWith("/meu-dia/") ||
    path.startsWith("/vistoria/prototipo/") ||
    path === "/proprietario-prototipo"
  )
    return "public";
  return "admin";
}

// A URL já pode apontar para /login enquanto o Outlet ainda representa a rota privada anterior.
export function activeRoutePath(state: {
  matches: ReadonlyArray<{ fullPath: string }>;
  location: { pathname: string };
}) {
  return state.matches.length > 1
    ? state.matches[state.matches.length - 1]!.fullPath
    : state.location.pathname;
}
