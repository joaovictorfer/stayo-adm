import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ownerPortalPermissions } from "../../lib/owner-permissions";
import { OwnerDashboard } from "./OwnerDashboard";

vi.mock("@/lib/local-date", () => ({ localISODate: () => "2026-12-17" }));
vi.mock("./PortalExperience", () => ({
  PortalEmptyState: ({ title }: { title: string }) => title,
  PortalSkeleton: () => null,
}));

it("não apresenta totais nem confirma disponibilidade sem fonte de reservas do proprietário", () => {
  const html = renderToStaticMarkup(
    createElement(OwnerDashboard, {
      phase: "operation",
      permissions: ownerPortalPermissions("titular"),
      propertyName: "Imóvel de teste",
      consolidated: true,
      propertyCount: 2,
      reservations: undefined,
      timeline: [],
      pendingTasks: [{ id: "t", title: "Conferir o cadastro" }],
      goTo: vi.fn(),
    }),
  );
  expect(html).toContain("Conferir o cadastro");
  expect(html).not.toMatch(/Receita consolidada|Receita em apuração|Tudo em dia|R\$/);
});
