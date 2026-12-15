import { test, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";

for (const width of [320, 375, 390, 430, 768, 1440]) {
  test("consulta isolada · " + width, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (!/^(file|data):/.test(r.url())) errors.push(r.method());
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text().slice(0, 90));
    });
    await page.setViewportSize({ width, height: width > 500 ? 1000 : 844 });
    await page.goto(pathToFileURL("dist/owner-portfolio/Portal-Stayo-Previa.html").href);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const screen = async (name: string) => {
      await expect(page.locator("h1")).toBeVisible();
      expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      if (process.env["OWNER_PREVIEW_SHOTS"])
        await page.screenshot({ path: info.outputPath(name + ".png"), fullPage: true });
    };
    await expect(page.getByText(/Saída e entrada hoje/)).toBeVisible();
    await expect(page.locator(".op-photo")).toHaveCount(2);
    expect(
      await page
        .locator("img")
        .evaluateAll((all) =>
          all.every((i) => i instanceof HTMLImageElement && i.naturalWidth > 0),
        ),
    ).toBe(true);
    await screen("inicio");
    await page.getByRole("button", { name: /Último relatório/ }).click();
    await expect(page.locator(".op-balance")).toContainText("2.480,00");
    await button("Início").click();
    await page.getByLabel("Imóvel", { exact: true }).selectOption("");
    await button("Ver calendário de Serra · A302").click();
    await expect(page.locator(".op-agenda")).toContainText("Saída e entrada");
    await button("Todos os imóveis").click();
    await button("Calendário").click();
    await expect(page.getByText("1 de 2 imóveis com leitura completa.")).toBeVisible();
    const count = width === 320 ? 5 : width === 1440 ? 31 : 7;
    await expect(page.locator(".op-cell")).toHaveCount(count * 2);
    await screen("carteira");
    await button("Próximo período").click();
    await button("Período anterior").click();
    await button("Hoje").click();
    await button("Lista").click();
    await expect(page.locator(".op-agenda")).toHaveCount(count);
    await button("Grade").click();
    await button("Tentar novamente").click();
    await expect(page.locator(".op-alert")).toHaveCount(0);
    await page.getByRole("button", { name: /Serra · A302 · Quarta-feira, 16 de dezembro/ }).click();
    await button("Serra · A302").click();
    await expect(page.locator(".op-agenda h3")).toContainText("16 de dezembro");
    await screen("imovel");
    await button("Próximo período").click();
    await expect(page.getByText("Janeiro de 2027")).toBeVisible();
    await expect(page.getByRole("button", { name: /Continuação da estadia/ })).toHaveCount(1);
    await button("Próximo período").click();
    await expect(page.locator(".op-cell [data-state=free]")).toHaveCount(0);
    await expect(page.locator(".op-cell [data-state=unknown]")).toHaveCount(28);
    await page.getByLabel("Imóvel", { exact: true }).selectOption("b");
    await expect(page.getByLabel("Imóvel", { exact: true })).toHaveValue("b");
    await expect(page.locator(".op-cell").first()).toHaveAccessibleName(/Bosque · B204/);
    await button("Relatórios").click();
    await expect(page.getByText("Preliminar")).toBeVisible();
    await expect(page.locator(".op-balance")).toHaveCount(0);
    await page.getByLabel("Imóvel", { exact: true }).selectOption("a");
    await page.getByText("Ver composição").click();
    await expect(page.getByText("R$ 2.650,00")).toBeVisible();
    await screen("relatorios");
    await button("Competência").click();
    await button("Outubro").or(button("outubro")).first().click();
    await expect(page.locator(".op-balance").getByText("R$ 1.940,00")).toBeVisible();
    for (const type of ["Anual", "Consolidado"]) {
      await button(type).click();
      await expect(page.getByText(/Ainda não há relatórios/)).toBeVisible();
    }
    await button("Sair").click();
    await expect(page.getByText("Prévia encerrada")).toBeVisible();
    await expect(page.locator(".op-portfolio")).toHaveCount(0);
    await button("Reabrir prévia").click();
    await expect(page.getByText("Em confirmação", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
