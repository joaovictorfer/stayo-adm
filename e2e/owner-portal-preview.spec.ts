import { expect, test } from "@playwright/test";

const path = "/proprietarios/portal";

for (const width of [390, 1366]) {
  test(`prévia do proprietário em ${width}px sem API nem sincronização`, async ({
    page,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    expect(new URL(origin).hostname).toBe("127.0.0.1");
    const unexpected: string[] = [];
    page.on("pageerror", (error) => unexpected.push(error.message));
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const api = /^\/(api|_server|_serverFn|_functions|jobs)(\/|$)/i.test(url.pathname);
      if (url.origin === origin && request.method() === "GET" && !api) return route.continue();
      if (api || request.method() !== "GET" || ["fetch", "xhr"].includes(request.resourceType()))
        unexpected.push(request.method() + " " + url.pathname);
      return route.abort();
    });

    await page.setViewportSize({ width, height: 844 });
    if (width === 390) {
      await page.goto("/proprietarios", { waitUntil: "networkidle" });
      await page.getByRole("link", { name: /Portal do proprietário/i }).click();
    } else {
      await page.goto(path, { waitUntil: "networkidle" });
    }
    await expect(page).toHaveURL(origin + path);
    await expect(page.getByText(/Dados fictícios/i).first()).toBeVisible();
    expect(unexpected).toEqual([]);
    const portal = page.locator(".op-portfolio");
    const button = (name: string) => portal.getByRole("button", { name, exact: true });
    const retry = button("Tentar novamente em Bosque · B204");
    await retry.click();
    await expect(retry).toHaveCount(0);
    await button("Calendário").click();
    const grid = portal.getByRole("region", { name: "Grade de noites" });
    await expect(grid.locator('[aria-current="date"]')).toHaveCount(2);
    await button("Serra · A302").click();
    await expect(grid.locator('[aria-current="date"]')).toHaveCount(1);
    await expect(grid.locator(".op-cell").nth(27)).toBeVisible();
    await button("Próximo período").click();
    await expect(grid.locator('[aria-current="date"]')).toHaveCount(0);
    await button("Lista").click();
    await expect(portal.locator(".op-agenda").nth(27)).toBeVisible();
    await button("Grade").click();
    await button("Hoje").click();
    await expect(grid.locator('[aria-current="date"]')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await button("Sair").click();
    await expect(page).toHaveURL(/\/proprietarios\/?$/);
    await expect(portal).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}
