import { expect, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

const port = 8341;
const origin = `http://127.0.0.1:${port}`;
const login = `${origin}/login`;
let server: ViteDevServer;

test.describe.configure({ timeout: 90_000 });
test.use({ serviceWorkers: "block", trace: "off" });

test.beforeAll(async () => {
  server = await createServer({
    envFile: false,
    logLevel: "error",
    cacheDir: "node_modules/.vite-e2e-admin-login",
    server: { host: "127.0.0.1", port, strictPort: true, open: false },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(origin),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        "sb_publishable_e2e_simulada",
      ),
      "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(""),
    },
  });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});

test.beforeEach(async ({ context }) => {
  await context.routeWebSocket(
    (url) => url.host !== `127.0.0.1:${port}`,
    (ws) => ws.close(),
  );
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    return url.origin === origin &&
      request.method() === "GET" &&
      !/^\/(auth|rest|api|_serverFn)\//.test(url.pathname)
      ? route.continue()
      : route.abort();
  });
});

test.describe("antes da hidratação", () => {
  test.use({ javaScriptEnabled: false });
  test("o formulário entregue pelo servidor impede o envio nativo", async ({ page }) => {
    await page.goto(login);
    await expect(page.locator("form")).toHaveAttribute("method", /^post$/i);
    await expect(page.getByLabel("E-mail")).toBeDisabled();
    await expect(page.getByLabel("Senha")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Entrar" })).toBeDisabled();
  });
});

test("login lê preenchimento automático, comunica a recusa e reaproveita a sessão válida", async ({
  page,
}) => {
  const user = { id: crypto.randomUUID(), email: "equipe@example.invalid" };
  const credentials = { email: user.email, password: crypto.randomUUID() };
  const attempts: boolean[] = [];
  await page.route(`${origin}/**`, (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const endpoint = request.method() + " " + pathname;
    if (endpoint === "POST /rest/v1/rpc/admin_profiles_is_empty")
      return route.fulfill({ json: false });
    if (endpoint === "POST /auth/v1/token" && searchParams.get("grant_type") === "password") {
      const body = request.postDataJSON();
      attempts.push(body.email === credentials.email && body.password === credentials.password);
      if (attempts.length === 1)
        return route.fulfill({ status: 400, json: { message: "Invalid login credentials" } });
      return route.fulfill({
        json: {
          user,
          access_token: crypto.randomUUID(),
          refresh_token: crypto.randomUUID(),
          token_type: "bearer",
          expires_in: 3600,
        },
      });
    }
    if (endpoint === "GET /auth/v1/user") return route.fulfill({ json: user });
    if (endpoint === "GET /rest/v1/admin_profiles" && searchParams.get("id") === `eq.${user.id}`) {
      return route.fulfill({
        json: [{ id: user.id, full_name: "Equipe Teste", role: "viewer", active: true }],
      });
    }
    if (endpoint === "POST /rest/v1/audit_logs")
      return route.fulfill({ json: { id: "evento-simulado" } });
    return route.fallback();
  });

  await page.goto(login, { waitUntil: "networkidle" });
  const submit = page.getByRole("button", { name: "Entrar" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByLabel("E-mail")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Senha")).toHaveAttribute("autocomplete", "current-password");
  // Simula um gerenciador que preenche o DOM sem disparar input nem change.
  await page.locator("form").evaluate((form, { email, password }) => {
    form.querySelector<HTMLInputElement>('[name="email"]')!.value = email;
    form.querySelector<HTMLInputElement>('[name="password"]')!.value = password;
  }, credentials);
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Não foi possível entrar");
  expect(attempts).toEqual([true]);
  await expect(page).toHaveURL(login);

  await page.getByLabel("E-mail").fill(credentials.email);
  await page.getByLabel("Senha").fill(credentials.password);
  await submit.click();
  const menu = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(menu).toBeVisible({ timeout: 15_000 });
  await page.goto(login);
  await expect(page).toHaveURL(origin + "/", { timeout: 15_000 });
  await expect(menu).toBeVisible();
  expect(attempts).toEqual([true, true]);
});
