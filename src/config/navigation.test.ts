import { describe, expect, it } from "vitest";
import {
  activeRoutePath,
  blockedSectionFor,
  canSeeNav,
  canAccessModule,
  navigation,
  routeArea,
  searchableModules,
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
