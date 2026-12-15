import { expect, test, type Page } from "@playwright/test";

const coreId = "8dad980a-82de-43e2-8b0c-f13f631499ab";
const nav = (page: Page) => page.getByRole("navigation", { name: "Navegação principal" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((id) => {
    const sample = ["Araucária", "Hortênsia", "Jardim", "Solar", "Catedral", "Montanha"].map(
      (name, index) => ({
        id: "projeto-" + index,
        code: "IMP-0000" + index,
        status: index === 1 ? "prospect" : "ativo",
        operationalStatus:
          index === 1 ? "implantacao" : index === 3 ? "nao_classificado" : "operacao",
        nickname: name + " " + (100 + index),
        ownerName: "Contato " + (index + 1),
        capacity: index % 2 ? 6 : 4,
        corePropertyId: index === 0 ? id : null,
        createdAt: "2026-01-12T12:00:00Z",
        updatedAt: "2026-01-12T12:00:00Z",
      }),
    );
    localStorage.setItem("stayo-admin:implementations", JSON.stringify(sample));
  }, coreId);
});
test("Imóveis reúne fichas e preserva o destino oficial das estadias", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 828 });
  await page.goto("/imoveis", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/implantacao$/);
  await expect(nav(page).getByRole("link", { name: "Imóveis", exact: true })).toHaveCount(1);
  await expect(nav(page).locator("[aria-current=page]")).toHaveText("Imóveis");
  await expect(nav(page).getByText("Apartamentos")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Ver ficha de/ })).toHaveCount(6);
  await expect(page.getByRole("link", { name: /^Ver estadias de/ })).toHaveAttribute(
    "href",
    "/imoveis/" + coreId,
  );
  const contacts = await page
    .getByText(/^Contato [1-6]$/)
    .evaluateAll((cells) => cells.map((el) => el.getBoundingClientRect().x));
  expect(contacts).toHaveLength(6);
  expect(new Set(contacts).size).toBe(1);
  await page.screenshot({ path: "test-results/portfolio-1366.png", fullPage: true });
  await page.getByRole("checkbox", { name: "Vinculados ao APP" }).check();
  await expect(page.getByRole("link", { name: /^Ver ficha de/ })).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Vinculados ao APP" }).uncheck();
  await page.getByRole("searchbox").fill("hortensia");
  await expect(page.getByRole("link", { name: /^Ver ficha de/ })).toHaveText("Hortênsia 101");
  expect(page.url()).not.toContain("hortensia");
  await page.getByRole("button", { name: "Funil", exact: true }).click();
  await expect(page).toHaveURL(/modo=funil/);
  await expect(page.getByRole("link", { name: "Hortênsia 101" })).toBeVisible();
});
test("busca unificada encontra nomes anteriores e abre manutenção já filtrada", async ({
  page,
}) => {
  await page.goto("/configuracoes", { waitUntil: "networkidle" });
  await expect(page.locator('a[href="/configuracoes/integracoes"]')).toHaveCount(1);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Buscar no menu" });
  await dialog.getByRole("combobox").fill("apartamentos");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await expect(dialog.getByRole("option")).toContainText("Imóveis");
  await dialog.getByRole("combobox").fill("reparos");
  await expect(dialog.getByRole("option")).toContainText("Manutenção");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/operacao\/tarefas\?tipo=manutencao$/);
  await expect(nav(page).locator("[aria-current=page]")).toHaveText("Tarefas");
  await expect(page.getByRole("button", { name: "Nova manutenção" })).toBeVisible();
  const kinds = page.getByRole("group", { name: "Tipo de tarefa" });
  await expect(kinds.getByRole("button", { name: "Manutenção" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await kinds.getByRole("button", { name: "Todos os tipos" }).click();
  await expect(page).toHaveURL(/\/operacao\/tarefas$/);
  await page.goto("/operacao/manutencao", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/operacao\/tarefas\?tipo=manutencao$/);
});
test("menu móvel usa a mesma seleção e devolve o foco ao fechar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/implantacao", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: /^Ver ficha de/ })).toHaveCount(6);
  await page.screenshot({ path: "test-results/portfolio-390.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const trigger = page.getByRole("button", { name: "Abrir menu" });
  await trigger.click();
  await expect(nav(page).getByRole("link", { name: "Imóveis", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.screenshot({ path: "test-results/menu-390.png", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await nav(page).getByRole("link", { name: "Condomínios" }).click();
  await expect(page.getByRole("heading", { name: "Condomínios" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Menu do Admin" })).toBeHidden();
});
