import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const recordsKey = "stayo-admin:owner-records";
const codePattern = /^[0-9A-HJKMNP-TV-Z]{16}$/;

async function isolate(context: BrowserContext, origin: string, calls: string[]) {
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const api = /^\/(api|_server|_serverFn|_functions|jobs)(\/|$)/i.test(url.pathname);
    if (url.origin === origin && request.method() === "GET" && !api) return route.continue();
    if (api || request.method() !== "GET" || ["fetch", "xhr"].includes(request.resourceType()))
      calls.push(request.method() + " " + url.pathname);
    return route.abort();
  });
}

async function address(page: Page, origin: string) {
  const field = page.getByLabel("Link do portal", { exact: true });
  await expect(field).toBeVisible();
  await expect(field).toHaveJSProperty("readOnly", true);
  await expect(field).toHaveValue(/\/portal\/[A-Z0-9]{16}$/);
  const link = await field.inputValue();
  const code = link.split("/").at(-1)!;
  expect(code).toMatch(codePattern);
  expect(link).toBe(origin + "/portal/" + code);
  return { link, code };
}

test("cadastro gera endereço estável e copiável que não autentica o visitante", async ({
  page,
  browser,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          document.body.setAttribute("data-copied", value);
        },
      },
    });
  });
  const name = "Lia";
  await page.goto("/proprietarios", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Novo proprietário" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /^Nome/ }).fill(name);
  await dialog.getByRole("button", { name: "Criar cadastro" }).click();
  await expect(page).toHaveURL(/\/proprietarios\/[0-9a-f-]{36}$/i);
  const { link, code } = await address(page, origin);
  await page.getByRole("button", { name: "Copiar link", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", link);
  await page.reload({ waitUntil: "networkidle" });
  expect(await address(page, origin)).toEqual({ link, code });
  await page.goto("/proprietarios", { waitUntil: "networkidle" });
  const search = page.getByPlaceholder("Nome, telefone, e-mail ou código");
  await search.fill(link);
  await expect(page.getByLabel("Código do portal " + code)).toBeVisible();
  await search.fill(code.toLowerCase());
  await expect(page.getByLabel("Código do portal " + code)).toBeVisible();

  const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await isolate(guest, origin, calls);
    const visitor = await guest.newPage();
    await visitor.goto(link, { waitUntil: "networkidle" });
    const body = visitor.locator("body");
    await expect(body).toContainText(/Portal do proprietário/i);
    expect((await body.innerText()).replace(/[\s-]/g, "")).toContain(code);
    await expect(body).not.toContainText(name);
    const login = visitor.getByRole("link", { name: "Entrar com minha conta" });
    const dest = new URL((await login.getAttribute("href"))!, origin);
    expect(dest.pathname).toBe("/portal/login");
    expect(dest.searchParams.get("returnTo")).toBe("/portal/" + code);
    await expect(visitor.locator(".op-portfolio, .op-month, .op-grid")).toHaveCount(0);
    await visitor.goto(origin + "/portal/INVALIDO", { waitUntil: "networkidle" });
    await expect(body).toContainText("Endereço inválido");
    await expect(body).not.toContainText(name);
  } finally {
    await guest.close();
  }
  expect(calls).toEqual([]);
});

test("dois cadastros homônimos têm endereços distintos", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  await page.addInitScript(
    ({ ids, recordsKey }) => {
      if (localStorage.getItem(recordsKey)) return;
      const at = "2026-12-16T12:00:00Z";
      const records = ids.map((id) => ({
        id,
        name: "Homônimo Sintético",
        phone: null,
        email: null,
        document: null,
        lifecycleStatus: "prospect",
        coreOwnerId: null,
        createdAt: at,
        updatedAt: at,
      }));
      localStorage.setItem(recordsKey, JSON.stringify(records));
    },
    { ids, recordsKey },
  );
  await page.goto("/proprietarios", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Novo proprietário" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: /^Nome/ }).fill("Homonimo Sintetico");
  await expect(dialog.getByRole("link", { name: /Abrir ficha de/ })).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "Criar cadastro" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  const links = new Set<string>();
  for (const id of ids) {
    await page.goto("/proprietarios/" + id, { waitUntil: "networkidle" });
    await expect(page.locator("body")).toContainText("Homônimo Sintético");
    links.add((await address(page, origin)).link);
  }
  expect(links.size).toBe(2);
  expect(calls).toEqual([]);
});
