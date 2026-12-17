/** Permissões de apresentação do Admin. O servidor e a RLS autorizam os dados. */
export type StayoRole =
  "super_admin" | "admin" | "operations" | "commercial" | "finance" | "viewer";

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: string;
  roles: StayoRole[];
  children?: NavItem[];
}

export interface NavGroup {
  id: string;
  label: string;
  itemIds: string[];
  collapsible?: boolean;
}

export const navigation: NavItem[] = [
  {
    id: "dashboard",
    label: "Início",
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
    label: "Imóveis",
    path: "/implantacao",
    icon: "building",
    roles: ["super_admin", "admin", "operations", "commercial"],
    children: [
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
    label: "Resumo operacional",
    path: "/operacao",
    icon: "settings-automation",
    roles: ["super_admin", "admin", "operations"],
    children: [
      {
        id: "operations-agenda",
        label: "Agenda",
        path: "/operacao/agenda",
        icon: "calendar-days",
        roles: ["super_admin", "admin", "operations"],
      },
      {
        id: "operations-cleaning",
        label: "Limpeza",
        path: "/operacao/limpeza",
        icon: "brush",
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
        icon: "clipboard-list",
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
        label: "Custos operacionais",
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
    icon: "users",
    roles: ["super_admin", "admin", "commercial"],
    children: [
      {
        id: "owners-portal",
        label: "Portal do proprietário",
        path: "/proprietarios/portal",
        icon: "calendar",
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
    label: "Produtos e serviços",
    path: "/produtos",
    icon: "shopping-bag",
    roles: ["super_admin", "admin", "commercial"],
  },
  {
    id: "financial",
    label: "Extratos VF",
    path: "/financeiro",
    icon: "currency-dollar",
    roles: ["super_admin", "finance"],
    children: [
      {
        id: "financial-charges",
        label: "Cobranças",
        path: "/financeiro/cobrancas",
        icon: "receipt",
        roles: ["super_admin", "finance"],
      },
      {
        id: "financial-payout-report",
        label: "Repasses",
        path: "/financeiro/repasses",
        icon: "wallet",
        roles: ["super_admin", "finance"],
      },
    ],
  },
  {
    id: "bi",
    label: "Indicadores",
    path: "/bi",
    icon: "chart-bar",
    roles: ["super_admin", "admin"],
  },
  {
    id: "settings",
    label: "Configurações",
    path: "/configuracoes",
    icon: "settings",
    roles: ["super_admin", "admin"],
    children: [
      {
        id: "settings-migration",
        label: "Migração de dados",
        path: "/painel-migracao",
        icon: "server-2",
        roles: ["super_admin", "admin"],
      },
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
      ...(
        [
          ["comercial", "Condições comerciais", "file-text"],
          ["guias", "Catálogo de guias", "book"],
          ["auditoria", "Auditoria", "clipboard-list"],
        ] as const
      ).map(([key, label, icon]): NavItem => ({
        id: "settings-" + key,
        label,
        icon,
        path: "/configuracoes/" + key,
        roles: ["super_admin", "admin"],
      })),
    ],
  },
];

// O registro acima também protege links antigos. A navegação diária usa apenas
// os destinos abaixo. Busca e barra lateral partem do mesmo recorte por perfil.
export const navigationGroups: NavGroup[] = [
  { id: "home", label: "", itemIds: ["dashboard"] },
  {
    id: "operations",
    label: "Operação",
    itemIds: [
      "operations",
      "operations-agenda",
      "reservations",
      "operations-cleaning",
      "operations-tasks",
    ],
  },
  {
    id: "portfolio",
    label: "Portfólio",
    itemIds: ["implementation", "properties", "owners", "condominiums", "implementation-proposals"],
  },
  {
    id: "finance",
    label: "Financeiro",
    itemIds: ["financial-payout-report", "financial-charges", "operations-costs", "financial"],
    collapsible: true,
  },
  {
    id: "management",
    label: "Gestão",
    itemIds: [
      "operations-team",
      "operations-rules",
      "implementation-inventory",
      "implementation-suppliers",
      "bi",
    ],
    collapsible: true,
  },
  {
    id: "local",
    label: "Neste navegador",
    itemIds: ["inspections", "implementation-templates", "products"],
    collapsible: true,
  },
  { id: "system", label: "", itemIds: ["settings"] },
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

const byId = new Map(modules.map((item) => [item.id, item]));
const contextual: Record<string, string[]> = {
  owners: ["owners-portal", "owners-submissions"],
  "operations-tasks": ["operations-maintenance"],
  settings: [
    "settings-integrations",
    "settings-core",
    "settings-comercial",
    "settings-guias",
    "settings-auditoria",
    "settings-migration",
  ],
};

export function sidebarGroups(role: Role) {
  return navigationGroups
    .map(({ itemIds, ...group }) => ({
      ...group,
      items: itemIds.flatMap((id) => {
        if (id === "properties" && canAccessModule("implementation", role)) return [];
        const item = byId.get(id);
        return item && canAccessModule(id, role) ? [item] : [];
      }),
    }))
    .filter((group) => group.items.length);
}

export function sidebarSection(path: string, role: Role) {
  const item = moduleForPath(path);
  if (!item || !canAccessModule(item.id, role)) return null;
  if (item.id === "properties" && canAccessModule("implementation", role)) return "implementation";
  if (item.id === "operations-maintenance") return "operations-tasks";
  return Object.keys(contextual).find((parent) => contextual[parent]?.includes(item.id)) ?? item.id;
}

const keywords: Record<string, string> = {
  "owners-portal": "prévia calendário do proprietário demonstração",
  dashboard: "dashboard visão geral",
  implementation: "apartamentos implantação cadastro oportunidade contrato contratos minuta imóvel",
  properties: "apartamentos imóvel",
  reservations: "hóspedes check-in estadias reserva",
  "operations-team": "prestadores profissionais",
  "operations-maintenance": "reparos chamados",
  "operations-cleaning": "faxina limpeza dos imóveis",
  operations: "calendário preparação chegadas saídas check-in",
  "implementation-inventory": "itens faltantes compras enxoval",
  "implementation-templates": "modelos",
  "financial-payout-report": "relatório de repasse despesas",
  "financial-charges": "faturas",
  financial: "vf extratos",
  "settings-integrations": "pagar.me pagarme pagamentos",
  "settings-comercial": "taxas padrões",
  bi: "bi",
};

export function searchableModules(role: Role) {
  return sidebarGroups(role).flatMap((group) =>
    group.items.flatMap((item) => [
      { ...item, group: group.label, keywords: keywords[item.id] ?? "" },
      ...(contextual[item.id] ?? []).flatMap((id) => {
        const child = byId.get(id);
        return child && canAccessModule(id, role)
          ? [{ ...child, group: item.label, keywords: keywords[id] ?? "" }]
          : [];
      }),
    ]),
  );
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
