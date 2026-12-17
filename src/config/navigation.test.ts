import { describe, expect, it } from "vitest";
import {
  activeRoutePath,
  blockedSectionFor,
  canSeeNav,
  canAccessModule,
  navigation,
  routeArea,
  searchableModules,
  sidebarGroups,
  sidebarSection,
} from "./navigation";

const find = (id: string) =>
  navigation.flatMap((i) => [i, ...(i.children ?? [])]).find((i) => i.id === id)!;

describe("acesso por perfil", () => {
  it("comercial e consulta não abrem a operação", () => {
    expect(blockedSectionFor("/operacao/agenda", "commercial")?.id).toBe("operations-agenda");
    expect(blockedSectionFor("/operacao/equipe", "viewer")?.id).toBe("operations-team");
  });
  it("financeiro abre Custos, mas não Agenda", () => {
    expect(blockedSectionFor("/operacao/custos", "finance")).toBeNull();
    expect(blockedSectionFor("/operacao/agenda", "finance")).not.toBeNull();
  });
  it("operação abre agenda, equipe e custos", () => {
    for (const p of ["/operacao/agenda", "/operacao/equipe", "/operacao/custos"])
      expect(blockedSectionFor(p, "operations")).toBeNull();
  });
  it("Meu Dia não é bloqueado pelo menu", () => {
    expect(blockedSectionFor("/meu-dia/x", "viewer")).toBeNull();
  });
  it("financeiro vê o grupo Operação só para chegar em Custos", () => {
    expect(canSeeNav(find("operations"), "finance")).toBe(true);
    expect(canSeeNav(find("operations-agenda"), "finance")).toBe(false);
  });
  it("menu esconde Custos para comercial", () => {
    expect(canSeeNav(find("operations-costs"), "commercial")).toBe(false);
  });
});

describe("menu, tecla de busca e acesso direto", () => {
  it("mantém a prévia e a busca sob a mesma permissão de Proprietários", () => {
    const path = "/proprietarios/portal";
    expect(routeArea(path)).toBe("admin");
    for (const role of [
      "super_admin",
      "admin",
      "commercial",
      "operations",
      "finance",
      "viewer",
      "proprietario",
      undefined,
    ]) {
      const allowed = canAccessModule("owners", role);
      expect(canAccessModule("owners-portal", role)).toBe(allowed);
      expect(!blockedSectionFor(path, role)).toBe(allowed);
      expect(sidebarSection(path, role)).toBe(allowed ? "owners" : null);
      expect(searchableModules(role).some((item) => item.path === path)).toBe(allowed);
    }
  });

  it.each([undefined, null, "", "proprietario"])(
    "recusa perfis ausentes ou desconhecidos (%s)",
    (role) => {
      expect(canSeeNav(find("dashboard"), role)).toBe(false);
      expect(searchableModules(role)).toHaveLength(0);
      expect(blockedSectionFor("/implantacao/abc", role)?.id).toBe("implementation");
    },
  );

  it("não herda acesso à central através do submenu de custos", () => {
    expect(canAccessModule("operations", "finance")).toBe(false);
    expect(blockedSectionFor("/OPERACAO/", "finance")?.id).toBe("operations");
    expect(blockedSectionFor("/operacao/123", "finance")?.id).toBe("operations");
    const results = searchableModules("finance").map((item) => item.path);
    expect(results).toContain("/operacao/custos");
    expect(results).not.toContain("/operacao");
    expect(results).not.toContain("/operacao/agenda");
  });

  it("não oferece dados de reservas com papel de consulta", () => {
    expect(blockedSectionFor("/reservas/exemplo", "viewer")?.id).toBe("reservations");
  });

  it("oferece apenas destinos permitidos e sem repetição", () => {
    for (const role of ["super_admin", "admin", "commercial", "finance", "operations", "viewer"]) {
      const results = searchableModules(role).map((item) => item.path);
      expect(new Set(results).size).toBe(results.length);
      for (const path of results) expect(blockedSectionFor(path, role)).toBeNull();
    }
    expect(searchableModules("commercial").map((i) => i.path)).toContain("/implantacao/propostas");
    expect(searchableModules("admin").map((i) => i.path)).not.toContain(
      "/configuracoes/stayo-core",
    );
  });

  it("preserva o portal público e reserva a prévia por ID à equipe", () => {
    expect(routeArea("/portal/implantacao/exemplo")).toBe("portal");
    expect(routeArea("/portal/previa/exemplo")).toBe("preview");
    expect(routeArea("/meu-dia/exemplo")).toBe("public");
    expect(routeArea("/vistoria-implantacao/exemplo")).toBe("public");
    expect(routeArea("/cobranca/exemplo")).toBe("public");
    expect(routeArea("/login/")).toBe("login");
    expect(routeArea("/implantacao/exemplo")).toBe("admin");
  });
});

describe("permissão durante a troca de página", () => {
  it("preserva o gate da prévia interna até o login realmente montar", () => {
    const path = activeRoutePath({
      location: { pathname: "/login" },
      matches: [{ fullPath: "/" }, { fullPath: "/portal/previa/$id" }],
    });
    expect(routeArea(path)).toBe("preview");
  });

  it("não antecipa o acesso à rota seguinte", () => {
    const path = activeRoutePath({
      location: { pathname: "/operacao/custos" },
      matches: [{ fullPath: "/" }, { fullPath: "/operacao/agenda" }],
    });
    expect(blockedSectionFor(path, "finance")?.id).toBe("operations-agenda");
    expect(searchableModules("admin").some((item) => item.path === "/configuracoes")).toBe(true);
  });
});

describe("uma entrada por rotina na barra lateral", () => {
  it.each(["super_admin", "admin", "commercial", "operations", "viewer", "finance"])(
    "mostra apenas os destinos permitidos a %s",
    (role) => {
      const items = sidebarGroups(role).flatMap((g) => g.items);
      expect(new Set(items.map((i) => i.path)).size).toBe(items.length);
      expect(new Set(items.map((i) => i.label)).size).toBe(items.length);
      for (const item of items) {
        expect(blockedSectionFor(item.path, role)).toBeNull();
        expect(sidebarSection(item.path, role)).toBe(item.id);
      }
      const properties = items.filter((item) => item.label === "Imóveis");
      expect(properties.map((i) => i.path)).toEqual(
        role === "finance" ? [] : [role === "viewer" ? "/imoveis" : "/implantacao"],
      );
    },
  );
  it("seleciona a seção principal nos atalhos e detalhes antigos", () => {
    expect(sidebarSection("/imoveis/id", "admin")).toBe("implementation");
    expect(sidebarSection("/imoveis/id", "viewer")).toBe("properties");
    expect(sidebarSection("/proprietarios/cadastros", "commercial")).toBe("owners");
    expect(sidebarSection("/operacao/manutencao", "operations")).toBe("operations-tasks");
    expect(sidebarSection("/painel-migracao", "admin")).toBe("settings");
    expect(sidebarSection("/configuracoes/stayo-core", "admin")).toBeNull();
    expect(sidebarGroups(null)).toEqual([]);
  });
});
