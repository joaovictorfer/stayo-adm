import { expect, test, type Page } from "@playwright/test";
import type { AdminCondominium } from "../src/types/admin";
import type { ImplementationProject } from "../src/types/core";

const timestamps = { createdAt: "2026-01-12T12:00:00Z", updatedAt: "2026-01-12T12:00:00Z" };
const condo = {
  ...timestamps,
  id: "condo-a",
  name: "Residencial Árvore",
  address: "Rua Modelo, 10",
  city: "Gramado",
  state: "RS",
  neighborhood: "Centro",
  postalCode: null,
  hasConcierge: false,
  conciergePhone: null,
  coverImage: null,
  status: "complete",
} satisfies AdminCondominium;

const condos = [condo, { ...condo, id: "condo-b", city: "Canela" }];
const projects = ["condo-a", "condo-b", "condo-b"].map(
  (condominiumId, index): ImplementationProject => ({
    ...timestamps,
    id: "ficha-" + index,
    code: "IMP-TESTE-" + index,
    status: "prospect",
    operationalStatus: "implantacao",
    nickname: "Imóvel de teste " + index,
    ownerName: "Contato de teste " + index,
    ownerId: null,
    ownerPhone: null,
    condominiumId,
    condominiumName: condo.name,
    unit: String(101 + index),
    city: index === 0 ? "Gramado" : "Canela",
    address: null,
    postalCode: null,
    propertyType: null,
    bedrooms: null,
    capacity: null,
    responsibleUserId: null,
    startDateEstimate: null,
    completionDateEstimate: null,
    notes: null,
    origin: null,
    corePropertyId: null,
    coreOwnerId: null,
  }),
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ({ condos, projects }) => {
      for (const [key, rows] of Object.entries({
        "stayo-admin:admin-condominiums": condos,
        "stayo-admin:implementations": projects,
      })) {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(rows));
      }
    },
    { condos, projects },
  );
});

async function expectCurrentSection(page: Page, name: string) {
  const menu = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(menu.getByRole("link", { name, exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
}

test("Condomínios conta por ID e exige conferência antes de criar um homônimo", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/condominios", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: /Gramado/ })).toContainText("1 imóvel");
  await expect(page.getByRole("link", { name: /Canela/ })).toContainText("2 imóveis");
  await page.getByRole("button", { name: "Novo condomínio" }).click();
  const dialog = page.getByRole("dialog", { name: "Novo condomínio" });
  const name = dialog.getByRole("textbox", { name: "Nome do condomínio" });
  const city = dialog.getByRole("textbox", { name: "Cidade", exact: true });
  const submit = dialog.getByRole("button", { name: "Cadastrar condomínio" });
  await name.fill("  RESIDENCIAL  arvore ");
  const existing = dialog.getByRole("link", { name: "Abrir em nova aba" });
  await expect(existing).toHaveCount(2);
  await city.fill(" GRAmado ");
  await expect(existing).toHaveCount(1);
  await expect(existing).toHaveAttribute("href", "/condominios/condo-a");
  await expect(submit).toBeDisabled();
  await city.press("Enter");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("checkbox", { name: /Conferi/ }).check();
  await expect(submit).toBeEnabled();
  await city.fill("Canela");
  await expect(existing).toHaveAttribute("href", "/condominios/condo-b");
  await expect(submit).toBeDisabled();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialog).toBeHidden();
  const saved = await page.evaluate(() => localStorage.getItem("stayo-admin:admin-condominiums"));
  expect(JSON.parse(saved ?? "[]")).toEqual(condos);
});

test("Cadastros enviados abre a seção de proprietários da ficha escolhida", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/proprietarios", { waitUntil: "networkidle" });
  await expectCurrentSection(page, "Proprietários");
  await page.getByRole("link", { name: "Cadastros enviados", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cadastros enviados" })).toBeVisible();
  await expectCurrentSection(page, "Proprietários");
  const row = page.getByRole("link", { name: /IMP-TESTE-1/ });
  await expect(row).toHaveAttribute("href", "/implantacao/ficha-1?secao=proprietario");
  await row.click();
  await expect(page).toHaveURL(/\/implantacao\/ficha-1\?secao=proprietario$/);
  await expect(page.getByRole("main", { name: "Proprietários", exact: true })).toBeVisible();
  await expectCurrentSection(page, "Imóveis");
  const saved = await page.evaluate(() => localStorage.getItem("stayo-admin:implementations"));
  expect(JSON.parse(saved ?? "[]")).toEqual(projects);
});
