import { expect, test } from "@playwright/test";
import type { ImplementationProject } from "../src/types/core";

const project = {
  id: "fase-2b",
  code: "IMP-00001",
  status: "prospect",
  operationalStatus: "implantacao",
  nickname: "Apartamento de teste",
  ownerName: "Contato de teste",
  ownerId: null,
  ownerPhone: null,
  condominiumName: null,
  unit: null,
  address: null,
  postalCode: null,
  city: null,
  propertyType: null,
  bedrooms: null,
  capacity: null,
  responsibleUserId: null,
  startDateEstimate: null,
  completionDateEstimate: null,
  notes: null,
  origin: null,
  createdAt: "2026-01-12T12:00:00Z",
  updatedAt: "2026-01-12T12:00:00Z",
  corePropertyId: null,
  coreOwnerId: null,
} satisfies ImplementationProject;

const viewports = [
  { name: "mobile-375", width: 375, height: 812 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-430", width: 430, height: 932 },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1280", width: 1280, height: 900 },
] as const;

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
}

for (const viewport of viewports) {
  test(`Fase 2B mantém listagem e detalhe responsivos em ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // O adaptador local começa vazio. Uma ficha conhecida garante a cobertura do detalhe.
    await page.addInitScript((fixture) => {
      const key = "stayo-admin:implementations";
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([fixture]));
    }, project);
    // TanStack Start entrega HTML via SSR. Esperar networkidle evita clicar em
    // controles visíveis antes de o React terminar a hidratação no cliente.
    await page.goto("/implantacao", { waitUntil: "networkidle" });

    await expect(page.getByRole("heading", { name: "Imóveis" })).toBeVisible();
    const newOpportunity = page.getByRole("button", { name: "Nova oportunidade" });
    await expect(newOpportunity).toBeVisible();

    // A etapa inicial continua pedindo apenas o título, o contato e o telefone.
    await newOpportunity.click();
    const opportunityDialog = page.getByRole("dialog", { name: "Nova oportunidade" });
    await expect(opportunityDialog).toBeVisible();
    await expect(opportunityDialog.getByText("Etapa 1 de 5 · Contato")).toBeVisible();
    await expect(opportunityDialog.getByRole("textbox")).toHaveCount(3);
    for (const [name, value] of [
      ["Título da implantação", "Oportunidade leve preservada"],
      ["Nome do proprietário", "Contato Fase 1"],
      ["Telefone / WhatsApp", "(54) 99999-9999"],
    ] as const) {
      const field = opportunityDialog.getByRole("textbox", { name });
      await field.fill(value);
      await field.blur();
      await expect(field).toHaveAttribute("aria-invalid", "false");
    }
    await expect(opportunityDialog.getByRole("button", { name: "Continuar" })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await opportunityDialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(opportunityDialog).toBeHidden();
    const saved = await page.evaluate(() => localStorage.getItem("stayo-admin:implementations"));
    expect(JSON.parse(saved ?? "[]")).toEqual([project]);

    const tabs = page.getByRole("tablist", { name: "Filtros da página" });
    const all = tabs.getByRole("tab", {
      name: viewport.width < 768 ? "Todas (1)" : "Todas as fichas",
    });
    if (viewport.width < 768) {
      await expect(page.getByPlaceholder("Imóvel ou contato")).toBeVisible();
      await expect(tabs.getByRole("tab", { name: "Operação (0)" })).toBeVisible();
      await expect(tabs.getByRole("tab", { name: "Implantação (1)" })).toBeVisible();
      expect(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    await expect(page.getByRole("button", { name: "Lista", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(all).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab").first().press("End");
    await expect(tabs.getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab").last().press("Home");
    await expect(all).toBeFocused();
    await expect(all).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Cartões", exact: true }).click();
    await expect(page.getByRole("link", { name: project.nickname, exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: "Lista", exact: true }).click();
    const detail = page.getByRole("link", {
      name: "Ver ficha de " + project.nickname,
      exact: true,
    });
    await expect(detail).toHaveAttribute("href", /^\/implantacao\/fase-2b\?secao=visao$/);
    if (viewport.width < 640) {
      const title = page.getByText(project.nickname, { exact: true }).filter({ visible: true });
      await expect(title).toBeVisible();
      const clipped = await title.evaluate(
        (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      );
      expect(clipped).toBe(false);
    }
    if (viewport.width >= 768) {
      const row = page.getByRole("listitem").filter({ has: detail });
      const action = page
        .getByText(/Carregando agenda|Agenda indisponível/)
        .filter({ visible: true });
      const bounds = await action.boundingBox();
      expect(bounds).toBeTruthy();
      const rect = (await row.boundingBox())!;
      expect(bounds!.x + bounds!.width).toBeLessThan(rect.x + rect.width - 24);
    }
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: `test-results/phase2b-${viewport.name}-list.png`,
      fullPage: true,
    });

    await detail.click();
    await expect(page.getByLabel("Resumo da implantação")).toBeVisible();
    await page.getByRole("button", { name: /^Ver mais / }).click();
    await page.getByRole("button", { name: /^Reuniões / }).click();

    // Sem Supabase, a agenda indisponível não pode aparecer como uma agenda vazia.
    await expect(page.getByText("Agenda comercial desconectada.", { exact: true })).toBeVisible();
    await expect(page.getByText("Nenhuma reunião agendada.", { exact: true })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: `test-results/phase2b-${viewport.name}-detail.png`,
      fullPage: true,
    });
  });
}
