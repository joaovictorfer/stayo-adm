import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { ImplementationProject } from "../../types/core";
import type { ReviewScope } from "../../lib/c1-review";
import { AppPropertyLinkCard } from "../implantacao/ficha/AppPropertyLinkCard";
import { currentReview } from "./ReviewNotice";
import { ReservationPreparation } from "./ReservationPreparation";

const scope: ReviewScope = {
  active: true,
  implementation_ids: ["local-1", "local-2"],
  core_property_ids: ["core-1", "core-2"],
  reservation_ids: ["stay-1"],
  central_reservation_ids: [],
  task_ids: [],
};

const mockedReview = vi.fn<() => ReturnType<typeof currentReview>>(() => ({
  data: scope,
  isError: false,
  isPending: false,
  unavailable: false,
}));
vi.mock("@/lib/c1-review", () => import("../../lib/c1-review"));
vi.mock("@/lib/utils", () => import("../../lib/utils"));
vi.mock("@/lib/reservation-preparation", () => import("../../lib/reservation-preparation"));
vi.mock("@/lib/c1-review-client", () => ({ getCurrentReviewScope: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ useAuthSession: vi.fn() }));
vi.mock("@/components/admin/ReviewNotice", async () => ({
  ...(await import("./ReviewNotice")),
  useReviewScope: () => ({ ...mockedReview(), refetch: vi.fn() }),
}));
vi.mock("@/components/ui/button", () => import("../ui/button"));
vi.mock("@/lib/api/reservation-preparation-api", () => ({
  preparationQuery: () => ({
    queryKey: ["synthetic-preparation"],
    initialData: [],
    enabled: false,
  }),
}));
vi.mock("@/lib/api/core-client", () => ({ toggleReservationPreparation: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../lib/stayo-central/property-link.functions", () => ({
  appLinkAvailability: vi.fn(),
  searchAppProperties: vi.fn(),
  linkAppProperty: vi.fn(),
}));

function render(component: React.ReactElement) {
  const client = new QueryClient();
  try {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, component));
  } finally {
    client.clear();
  }
}

function linkCard(id: string, corePropertyId: string) {
  return render(
    createElement(AppPropertyLinkCard, {
      implementation: { id, corePropertyId } as ImplementationProject,
    }),
  );
}

describe("C1 · indicação administrativa em dados sintéticos", () => {
  it.each([
    ["local-1", "other"],
    ["local-2", "other"],
    ["other", "core-1"],
    ["other", "core-2"],
  ])("mantém a ficha %s / %s em revisão sem confirmar o vínculo", (id, core) => {
    const html = linkCard(id, core);
    expect(html).toContain("Vínculo em revisão");
    expect(html).not.toContain("Vinculado ao APP");
    expect(html).not.toContain("Confirmar vínculo");
  });

  it("mantém o indicador normal nas outras fichas", () => {
    expect(linkCard("other", "other")).toContain("Vinculado ao APP");
  });

  it.each([
    ["local-2", "unseen"],
    ["other", "stay-1"],
  ])(
    "permite conferir e impede marcar cinco itens por ficha %s ou reserva %s",
    (implementationId, reservationId) => {
      const html = render(
        createElement(ReservationPreparation, { implementationId, reservationId }),
      );
      expect(html).toContain("Vínculo em revisão");
      expect(html).toContain("Checklist de check-in");
      expect(html.match(/<button[^>]* disabled=/g)).toHaveLength(5);
    },
  );

  it("preserva o checklist dos demais imóveis", () => {
    const html = render(
      createElement(ReservationPreparation, { implementationId: "other", reservationId: "other" }),
    );
    expect(html.match(/<button/g)).toHaveLength(5);
    expect(html).not.toMatch(/<button[^>]* disabled=/);
    expect(html).not.toContain("Vínculo em revisão");
  });
});

describe("C1.1 · estado da conferência", () => {
  const valid = {
    data: scope,
    isPaused: false,
    isFetching: false,
    isError: false,
    isPending: false,
  };
  it.each([
    ["carregando", { ...valid, isPending: true, data: undefined }],
    ["reconferindo", { ...valid, isFetching: true }],
    ["sem conexão", { ...valid, isPaused: true }],
    ["sem dados", { ...valid, data: undefined }],
    ["falha com resposta antiga", { ...valid, isError: true }],
  ] as const)("impede confirmar, vincular ou alterar enquanto %s", (_, query) => {
    const state = currentReview(query, true, false);
    expect(state.unavailable).toBe(true);
    expect(state.data).toBeUndefined();
    mockedReview.mockReturnValue(state);
    const link = linkCard("other", "other");
    const html = render(
      createElement(ReservationPreparation, { implementationId: "other", reservationId: "other" }),
    );
    for (const view of [link, html]) {
      expect(view).toContain(state.isError ? "Tentar novamente" : "Conferindo vínculos");
      expect(view).not.toMatch(
        /Vinculado ao APP|Vínculo em revisão|Confirmar vínculo|Preparação concluída ·/,
      );
    }
    expect(html).toContain("Checklist de check-in");
    expect(html.match(/<button[^>]* disabled=/g)).toHaveLength(5);
  });
  it("descarta resposta de uma sessão anterior e reabilita só após consulta bem-sucedida", () => {
    expect(currentReview(valid, false, true).isPending).toBe(true);
    expect(currentReview(valid, false, false)).toMatchObject({
      unavailable: true,
      data: undefined,
    });
    mockedReview.mockReturnValue(currentReview(valid, true, false));
    expect(linkCard("other", "other")).toContain("Vinculado ao APP");
    expect(linkCard("local-1", "other")).toContain("Vínculo em revisão");
  });
});
