// npm run build:owner && node tests/owner-calendar/visual.mjs
// HTML e bundle reais. Todas as leituras são sintéticas e interceptadas antes da rede.
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";

const origin = "https://proprietario.invalid";
const path = "/portal/proprietario";
const today = "2026-12-16";
const token = randomBytes(32).toString("base64url");
const csrf = randomBytes(32).toString("hex");
const refs = ["a".repeat(64), "b".repeat(64)];
const labels = ["Serra · A302", "Bosque · B204"];
const vite = await createServer({
  configFile: false,
  envDir: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const documentResponse = await (async () => {
  try {
    const { portalPage } = await vite.ssrLoadModule("/src/lib/owner-calendar/page.server.ts");
    const response = await portalPage();
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: await response.text(),
    };
  } finally {
    await vite.close();
  }
})();

const assets = new Map([
  [
    "/owner-assets/portal.js",
    { contentType: "text/javascript", body: await readFile("public/owner-assets/portal.js") },
  ],
  [
    "/owner-assets/portal.css",
    { contentType: "text/css", body: await readFile("public/owner-assets/portal.css") },
  ],
  [
    "/apple-touch-icon.png",
    { contentType: "image/png", body: await readFile("public/apple-touch-icon.png") },
  ],
]);

function properties(from, until, now) {
  return labels.map((label, i) => {
    const nights = {};
    for (let t = Date.parse(from); t < Date.parse(until); t += 86400000) {
      const date = new Date(t).toISOString().slice(0, 10);
      let night = { state: "free", quality: "verified", arrival: false, departure: false };
      if (date === today)
        night =
          i === 0
            ? { state: "occupied", quality: "verified", arrival: true, departure: true }
            : { state: "unknown", quality: "partial", arrival: null, departure: null };
      if (date === "2026-12-17" && i === 0) night.departure = true;
      if (date === "2026-12-01" && i === 0)
        night = {
          state: "occupied",
          quality: "verified",
          arrival: false,
          departure: false,
          continues: true,
        };
      if (date === "2027-01-01") night.state = i === 0 ? "maintenance" : "owner_use";
      if (date === "2027-01-02")
        night = { state: "blocked", quality: "partial", arrival: null, departure: null };
      nights[date] = night;
    }
    return {
      ref: refs[i],
      label,
      nights,
      lastReliableAt: new Date(now - 5000).toISOString(),
      validThrough: new Date(now + 300000).toISOString(),
    };
  });
}

async function journey(browser, width, scenario = "visual") {
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width, height: width > 500 ? 1000 : 844 },
    timezoneId: "Asia/Tokyo",
    locale: "en-US",
  });
  if (scenario === "refresh") await page.clock.install();
  const errors = [];
  const readActivity = [];
  let offset = 0;
  const calls = [];
  let denied = false;
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes(token) || m.text().includes(csrf)) errors.push("segredo no console");
  });
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const endpoint = method + " " + url.pathname;
    const headers = await req.allHeaders();
    const abort = (reason) => {
      errors.push(reason);
      return route.abort();
    };
    if (url.origin !== origin) return abort("destino externo");
    if (url.href.includes(token) || JSON.stringify(headers).includes(token))
      return abort("token exposto");
    if (endpoint === "GET " + path) return route.fulfill(documentResponse);
    if (method === "GET" && assets.has(url.pathname))
      return route.fulfill(assets.get(url.pathname));
    if (
      method === "GET" &&
      url.pathname.startsWith("/__l5e/assets-v1/") &&
      ["stayo-logo-green.png", "stayo-logo-square-green.png"].includes(
        url.pathname.split("/").at(-1),
      )
    )
      return route.fulfill(assets.get("/apple-touch-icon.png"));
    calls.push(endpoint);
    if (headers["x-stayo-portal"] !== "1")
      return abort("requisição sem identificador do portal " + req.resourceType());
    if (headers["referer"]) return abort("origem compartilhada por referer");
    if (method !== "GET" && headers["origin"] !== origin) return abort("origem ausente");
    const now = Date.now() + offset;
    const expiresAt = new Date(now + 1800000).toISOString();
    const ok = (data, status = 200) =>
      route.fulfill({ status, json: { data, meta: { request_id: randomUUID() } } });
    if (endpoint === "POST /api/owner/v1/sessions") {
      if (req.postDataJSON()?.token !== token) return abort("troca inválida");
      return ok({ csrf, expiresAt }, 201);
    }
    if (req.postData()?.includes(token)) return abort("token reutilizado");
    if (endpoint === "DELETE /api/owner/v1/session") {
      if (headers["x-csrf-token"] !== csrf) return abort("saída sem CSRF");
      return route.fulfill({ status: 204 });
    }
    const overview = endpoint === "GET /api/owner/v1/overview";
    if (overview || endpoint === "GET /api/owner/v1/calendar") {
      readActivity.push(headers["x-owner-activity"]);
      if (denied)
        return route.fulfill({
          status: 401,
          json: {
            error: { code: "invalid_access", retryable: false },
            meta: { request_id: randomUUID() },
          },
        });
      const from = overview ? "2026-12-09" : url.searchParams.get("from");
      const until = overview ? "2027-01-27" : url.searchParams.get("until");
      if (
        !(Date.parse(from) < Date.parse(until)) ||
        Date.parse(until) - Date.parse(from) > 93 * 86400000
      )
        return abort("período fora do contrato");
      const results = properties(from, until, now);
      if (scenario === "refresh" && !offset)
        for (const result of results) result.validThrough = new Date(now + 5000).toISOString();
      return ok({
        properties: results,
        today,
        from,
        until,
        now,
        csrf,
        expiresAt,
      });
    }
    return abort("operação fora da lista permitida");
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  async function screen(name) {
    await expect(page.locator("h1")).toBeVisible();
    expect(await page.locator("html").evaluate((e) => e.scrollWidth)).toBeLessThanOrEqual(width);
    const small = await page
      .locator(".op-portfolio button:visible,.op-portfolio select:visible")
      .evaluateAll((all) =>
        all.filter((e) => e.offsetWidth < 44 || e.offsetHeight < 44).map((e) => e.className),
      );
    expect(small).toEqual([]);
    if (process.env["OWNER_CALENDAR_SHOTS"])
      await page.screenshot({
        path: "test-results/owner-calendar/" + width + "-" + name + ".png",
        fullPage: false,
      });
  }
  try {
    await page.goto(origin + path + "#k=" + token);
    await expect(button("Abrir meu portal")).toBeVisible();
    expect(page.url() === origin + path).toBe(true);
    expect(calls).toEqual([]);
    await button("Abrir meu portal").click();
    await expect(page.getByText(/Saída e entrada hoje/)).toBeVisible();
    expect(calls.filter((c) => c.startsWith("POST "))).toHaveLength(1);
    expect(
      await page.evaluate(() => [localStorage.length, sessionStorage.length, location.hash]),
    ).toEqual([0, 0, ""]);
    expect((await page.content()).includes(token)).toBe(false);
    await expect(button("Relatórios")).toHaveCount(0);
    if (scenario === "refresh") {
      expect(readActivity).toEqual(["1"]);
      await expect(page.locator(".op-strip [data-state=free]").first()).toBeVisible();
      offset = 6000;
      await page.clock.fastForward(offset);
      await expect(page.locator(".op-strip [data-state=free]")).toHaveCount(0);
      await expect(page.getByText("Dados desatualizados").first()).toBeVisible();
      offset = 61000;
      await page.clock.fastForward(55000);
      await expect(page.locator(".op-strip [data-state=free]").first()).toBeVisible();
      expect(readActivity).toEqual(["1", "0"]);
      await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
      );
      await expect(page.locator("#owner")).toBeHidden();
      await expect(page.locator(".op-portfolio")).toHaveCount(0);
      denied = true;
      await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
      );
      await expect(page.getByText("Acesso indisponível")).toBeVisible();
      await expect(page.locator("body")).not.toContainText(labels[0]);
      expect(readActivity).toEqual(["1", "0", "0"]);
      return;
    }
    if (scenario === "revoked") {
      denied = true;
      await button("Ver calendário de " + labels[0]).click();
      await expect(page.locator(".op-portfolio")).toHaveCount(0);
      await expect(page.getByText("Acesso indisponível")).toBeVisible();
      await expect(page.locator("body")).not.toContainText(labels[0]);
      return;
    }
    await screen("inicio");
    await button("Calendário").click();
    await expect(page.getByText("1 de 2 imóveis com leitura completa.")).toBeVisible();
    const count = width < 375 ? 5 : width >= 1040 ? 31 : 7;
    await expect(page.locator(".op-cell")).toHaveCount(count * 2);
    await screen("carteira");
    await button("Entenda a legenda").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await button("Fechar legenda").click();
    await button("Próximo período").click();
    await button("Período anterior").click();
    await button("Hoje").click();
    await button("Lista").click();
    await expect(page.locator(".op-agenda")).toHaveCount(count);
    await button("Grade").click();
    await button(labels[0]).click();
    await expect(page.locator(".op-agenda")).toContainText("Saída e entrada");
    await expect(page.locator(".op-month .op-cell")).toHaveCount(31);
    await expect(page.locator(".op-month .op-cell").first()).toHaveAccessibleName(
      /Continuação da estadia/,
    );
    await screen("imovel");
    await button("Próximo período").click();
    await expect(page.getByText("Janeiro de 2027")).toBeVisible();
    await expect(page.locator(".op-cell").first()).toHaveAccessibleName(
      /Serra · A302 .*Manutenção/,
    );
    await expect(page.locator(".op-cell").nth(1)).toHaveAccessibleName(/Atualização pendente/);
    await page.getByLabel("Imóvel", { exact: true }).selectOption(refs[1]);
    await expect(page.locator(".op-cell").first()).toHaveAccessibleName(
      /Bosque · B204 .*Uso próprio/,
    );
    await expect(page.locator(".op-cell[aria-label*=Serra]")).toHaveCount(0);
    await button("Todos os imóveis").click();
    await button("Hoje").click();
    await button("Início").click();
    await expect(page.getByText(/Saída e entrada hoje/)).toBeVisible();
    await button("Sair").click();
    await expect(page.locator(".op-portfolio")).toHaveCount(0);
    await expect.poll(() => calls.includes("DELETE /api/owner/v1/session")).toBe(true);
    await expect(page.locator("body")).not.toContainText(labels[0]);
    expect(page.url() === origin + path).toBe(true);
  } finally {
    await page.close();
    expect(errors).toEqual([]);
  }
}
const executablePath = process.env["CHROMIUM_PATH"];
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
try {
  for (const width of [320, 375, 390, 430, 768, 1440]) {
    await journey(browser, width);
    console.log("Calendário e carteira validados em " + width + " px");
  }
  await journey(browser, 390, "revoked");
  console.log("Sessão recusada e dados retirados da tela");
  await journey(browser, 390, "refresh");
  console.log("Validade das noites, leitura sem atividade e retomada com recusa validadas");
} finally {
  await browser.close();
}
