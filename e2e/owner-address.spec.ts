import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { addDaysISO, localISODate } from "../src/lib/local-date";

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
  await expect(page.getByRole("button", { name: "Abrir portal", exact: true })).toBeVisible();
  await expect(field).toHaveCount(0);
  await page.getByRole("button", { name: "Gerenciar link", exact: true }).click();
  await expect(field).toBeVisible();
  await expect(field).toHaveJSProperty("readOnly", true);
  await expect(field).toHaveValue(/\/portal\/[A-Z0-9]{16}#[a-f0-9]{64}$/);
  const link = await field.inputValue();
  const code = new URL(link).pathname.split("/").at(-1)!;
  expect(code).toMatch(codePattern);
  expect(link).toBe(origin + "/portal/" + code + "#" + "a".repeat(64));
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  return { link, code };
}

test("cadastro gera link estável com entrada direta e CPF apenas no download", async ({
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
    const callsToPortal: string[] = [];
    const ref = "b".repeat(64);
    const day = localISODate();
    const months: string[] = [];
    await visitor.route(origin + "/api/public/portal-direct", async (route) => {
      const request = route.request();
      expect(request.method()).toBe("POST");
      expect(request.headers()["x-stayo-portal"]).toBe("1");
      const body = request.postDataJSON();
      expect(body.code).toBe(code);
      if (body.action === "calendar") {
        expect(Object.keys(body).sort()).toEqual(["action", "code", "from", "until"]);
        months.push(body.from);
        const nights =
          body.from <= day && day < body.until
            ? {
                [day]: {
                  state: "occupied",
                  quality: "partial",
                  arrival: null,
                  departure: null,
                  origin: "Booking.com",
                  checkIn: day,
                  checkOut: addDaysISO(day, 2),
                },
              }
            : {};
        return route.fulfill({
          json: {
            from: body.from,
            until: body.until,
            properties: [{ ref, guideStatus: "ready", nights }],
          },
        });
      }
      callsToPortal.push(body.action);
      if (body.action === "open" && body.secret === "a".repeat(64)) {
        expect(body.cpf).toBeUndefined();
        return route.fulfill({
          json: {
            code,
            ttl: 1800,
            reviewing: false,
            properties: [{ ref, label: "Imóvel 01" }],
            reports: [
              { ref: "c".repeat(64), propertyRef: ref, competence: "2026-11", label: "Imóvel 01" },
            ],
          },
        });
      }
      if (body.action === "download") {
        expect(body.secret).toBeUndefined();
        if (body.cpf === "52998224725")
          return route.fulfill({ body: "%PDF-1.7\n%%EOF", contentType: "application/pdf" });
        return route.fulfill({ status: 403 });
      }
      return route.fulfill({ status: 401 });
    });
    await visitor.goto(link, { waitUntil: "networkidle" });
    const body = visitor.locator("body");
    await expect(body).toContainText(/Portal do proprietário/i);
    expect((await body.innerText()).replace(/[\s-]/g, "")).toContain(code);
    await expect(body).not.toContainText(name);
    await expect(visitor).toHaveURL(origin + "/portal/" + code);
    await expect(visitor.locator(".op-portfolio")).toBeVisible();
    await expect(body).not.toContainText(/entrar com|senha|e-mail|login/i);
    await expect(visitor.locator("input")).toHaveCount(0);
    await visitor.getByRole("button", { name: "Calendário", exact: true }).click();
    await expect(body).toContainText("Calendário do Guia Stayo");
    await expect(visitor.locator(".op-agenda")).toContainText("Booking.com");
    await expect(visitor.locator(".op-agenda")).toContainText("2 noites");
    await expect(body).not.toContainText(/Livre|CPF|senha/i);
    await visitor.getByRole("button", { name: "Próximo período" }).click();
    await expect(body).toContainText("Calendário do Guia Stayo");
    await expect(body).not.toContainText("Booking.com");
    await expect(body).toContainText("Em confirmação");
    expect(months.length).toBeGreaterThanOrEqual(2);
    await visitor.getByRole("button", { name: "Relatórios", exact: true }).click();
    await expect(visitor.locator("input")).toHaveCount(0);
    await visitor.getByRole("button", { name: "Baixar PDF" }).click();
    const cpf = visitor.getByLabel("CPF do proprietário");
    const ok = visitor.getByRole("button", { name: "Confirmar e baixar" });
    expect(callsToPortal).toEqual(["open"]);
    await cpf.fill("11111111111");
    await expect(ok).toBeDisabled();
    await cpf.fill("11144477735");
    await ok.click();
    await expect(visitor.getByRole("dialog").getByRole("alert")).toBeVisible();
    await expect(cpf).toHaveValue("");
    await cpf.fill("52998224725");
    const arriving = visitor.waitForEvent("download");
    await ok.click();
    expect((await arriving).suggestedFilename()).toBe("Stayo-2026-11.pdf");
    await expect(visitor.getByRole("dialog")).toHaveCount(0);
    expect(callsToPortal).toEqual(["open", "download", "download"]);
    await visitor.reload({ waitUntil: "networkidle" });
    await expect(body).toContainText("É preciso o link completo");
    await expect(body).not.toContainText(/login|senha|e-mail/i);
    await expect(visitor.locator(".op-portfolio")).toHaveCount(0);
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

test("o calendário separa revisão, falha de leitura e revogação sem expor o último resultado", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  const ref = "d".repeat(64);
  const code = "KPTDJE6EPAYRQ8SA";
  let count = 0;
  await page.route(origin + "/api/public/portal-direct", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "open")
      return route.fulfill({
        json: {
          code,
          ttl: 1200,
          reviewing: true,
          properties: [{ ref, label: "Imóvel 02" }],
          reports: [],
        },
      });
    expect(body.action).toBe("calendar");
    expect(body.cpf).toBeUndefined();
    count++;
    if (count === 1)
      return route.fulfill({
        json: {
          from: body.from,
          until: body.until,
          properties: [{ ref, guideStatus: "review", nights: {} }],
        },
      });
    return route.fulfill({ status: count === 2 ? 503 : 401 });
  });
  await page.goto(origin + "/portal/" + code + "#" + "a".repeat(64), { waitUntil: "networkidle" });
  const body = page.locator("body");
  await expect(body).toContainText("Calendário em revisão");
  await expect(body).not.toContainText(/Livre|Reservado|Airbnb|Booking/);
  await page.getByRole("button", { name: "Calendário", exact: true }).click();
  await expect(body).toContainText("Calendário indisponível");
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(body).toContainText("Acesso encerrado");
  await expect(body).not.toContainText(/Imóvel 02|senha|CPF/);
  expect(calls).toEqual([]);
});

test("estadias seguem o imóvel e o mês, sem repetir noites nem revelar dados após falha", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  await page.clock.setFixedTime(new Date("2026-12-20T15:00:00Z"));
  await page.setViewportSize({ width: 1366, height: 860 });
  const code = "KPTDJE6EPAYRQ8SA";
  const a = { ref: "a".repeat(64), label: "Imóvel A" };
  const b = { ref: "b".repeat(64), label: "Imóvel B" };
  const c = { ref: "c".repeat(64), label: "Imóvel C" };
  await page.route(origin + "/api/public/portal-direct", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "open")
      return route.fulfill({
        json: { code, ttl: 1800, reviewing: true, properties: [a, b, c], reports: [] },
      });
    expect(body.action).toBe("calendar");
    const { from, until } = body;
    if (from === "2027-02-01") return route.fulfill({ status: 503 });
    const night = { quality: "partial", arrival: null, departure: null };
    const stay = (checkIn: string, checkOut: string, channel?: string) => {
      const dates: Record<string, unknown> = {};
      for (let date = checkIn; date < checkOut; date = addDaysISO(date, 1)) {
        if (date >= from && date < until)
          dates[date] = { ...night, state: "occupied", checkIn, checkOut, origin: channel };
      }
      return dates;
    };
    const nights = {
      ...stay("2026-12-28", "2026-12-29"),
      ...stay("2026-12-29", "2027-01-02", "Airbnb"),
      ...(from <= "2026-12-25" && "2026-12-25" < until
        ? { "2026-12-25": { ...night, state: "blocked" } }
        : {}),
    };
    return route.fulfill({
      json: {
        from,
        until,
        properties: [
          { ref: a.ref, guideStatus: "ready", nights },
          { ref: b.ref, guideStatus: "ready", nights: stay("2026-12-29", "2027-01-02", "Direta") },
          { ref: c.ref, guideStatus: "review", nights: {} },
        ],
      },
    });
  });
  await page.goto(origin + "/portal/" + code + "#" + "a".repeat(64), { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Calendário", exact: true }).click();
  await page.getByRole("button", { name: "Estadias", exact: true }).click();
  const stays = page.getByRole("region", { name: "Estadias do período" });
  const property = (name: string) => stays.getByRole("region", { name, exact: true });
  const rows = property(a.label).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("1 noite");
  await expect(rows.first()).toContainText("Origem em confirmação");
  await expect(rows.last()).toContainText("Airbnb");
  await expect(rows.last()).toContainText("4 noites");
  await expect(rows.last().locator("time")).toHaveText(["29/12/2026", "02/01/2027"]);
  await expect(property(b.label).getByRole("listitem")).toHaveCount(1);
  await expect(property(b.label)).toContainText("Direta");
  await expect(property(c.label)).toContainText("Calendário em revisão");
  await expect(stays).not.toContainText(/Bloqueado|Livre|CPF|Hóspede/);
  await page.getByRole("combobox", { name: "Imóvel" }).selectOption(a.ref);
  await expect(stays).not.toContainText(/Direta|Imóvel B|Imóvel C/);
  for (const width of [320, 375, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(rows).toHaveCount(2);
    expect(await stays.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.getByText("Ver agenda diária e bloqueios").click();
  await expect(page.locator(".op-agenda").filter({ hasText: "Bloqueado" })).toHaveCount(1);
  await page.getByRole("button", { name: "Próximo período" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator("time")).toHaveText(["29/12/2026", "02/01/2027"]);
  await expect(stays).not.toContainText(/28\/12\/2026|Direta/);
  await page.getByRole("button", { name: "Próximo período" }).click();
  await expect(page.getByText("Calendário indisponível", { exact: true })).toBeVisible();
  await expect(stays).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/Airbnb|02\/01\/2027|Direta/);
  expect(calls).toEqual([]);
});

test("link exclusivo de calendário abre sem senha, oculta relatórios e atualiza a carteira após retirada", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  await page.setViewportSize({ width: 375, height: 825 });
  const code = "KPTDJE6EPAYRQ8SA";
  const item = { ref: "a".repeat(64), label: "AB-X777" };
  let resumed = false;
  await page.route(origin + "/api/public/portal-direct", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "calendar") {
      expect(body.ownerId).toBeUndefined();
      return route.fulfill({ json: { from: body.from, until: body.until, properties: [] } });
    }
    if (body.action === "resume") resumed = true;
    return route.fulfill({
      json: {
        code,
        ttl: 1800,
        calendarOnly: true,
        reviewing: false,
        properties: resumed ? [] : [item],
        reports: [],
      },
    });
  });
  await page.goto(origin + "/portal/" + code + "#" + "a".repeat(64), { waitUntil: "networkidle" });
  await expect(page.locator("body")).toContainText("Assim que um imóvel for liberado");
  expect(resumed).toBe(true);
  await expect(page.locator("body")).not.toContainText(/AB-X777|Relatórios|CPF|senha|e-mail/i);
  expect(calls).toEqual([]);
});

test("a ficha abre o calendário em nova aba em uma chamada e preserva a ficha original", async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(context, origin, calls);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await context.addInitScript(
    ({ id, recordsKey, now }) => {
      localStorage.setItem(
        recordsKey,
        JSON.stringify([
          {
            id,
            name: "Proprietária de teste",
            phone: null,
            email: null,
            document: null,
            lifecycleStatus: "ativo",
            coreOwnerId: null,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      );
    },
    { id, recordsKey, now },
  );
  const actions: string[] = [];
  await context.route(origin + "/api/public/portal-direct", async (route) => {
    const request = route.request();
    const input = request.postDataJSON();
    actions.push(input.action);
    const ref = "c".repeat(64);
    const today = localISODate();
    const from = today.slice(0, 7) + "-01";
    const next = new Date(from + "T12:00:00Z");
    next.setUTCMonth(next.getUTCMonth() + 1);
    const until = next.toISOString().slice(0, 10);
    if (input.action !== "open") return route.fulfill({ status: 403 });
    expect(input.secret).toBe("a".repeat(64));
    expect(request.headers()["x-stayo-calendar"]).toMatch(/^(5|7|31)$/);
    return route.fulfill({
      json: {
        code: input.code,
        ttl: 1800,
        calendarOnly: true,
        reviewing: false,
        reports: [],
        properties: [{ ref, label: "AA-B101" }],
        initialCalendar: {
          from,
          until,
          properties: [
            {
              ref,
              guideStatus: "ready",
              nights: {
                [today]: {
                  state: "occupied",
                  quality: "partial",
                  arrival: null,
                  departure: null,
                  origin: "Airbnb",
                  checkIn: today,
                  checkOut: addDaysISO(today, 1),
                },
              },
            },
          ],
        },
      },
    });
  });
  await page.goto("/proprietarios/" + id, { waitUntil: "networkidle" });
  for (const width of [375, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.getByRole("button", { name: "Abrir portal" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  }
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "Abrir portal" }).click();
  const portal = await opened;
  await expect(portal.locator(".op-agenda")).toContainText("Airbnb");
  await portal.waitForLoadState("networkidle");
  expect(await portal.evaluate(() => window.opener === null)).toBe(true);
  expect(new URL(portal.url()).hash).toBe("");
  expect(actions).toEqual(["open"]);
  expect(calls).toEqual([]);
  expect(page.url()).toBe(origin + "/proprietarios/" + id);
  await portal.close();
});

test("publicação nominal exige CPF no PDF e mantém o calendário sem valores", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const calls: string[] = [];
  await isolate(page.context(), origin, calls);
  await page.setViewportSize({ width: 375, height: 825 });
  const code = "KPTDJE6EPAYRQ8SA";
  const property = { ref: "a".repeat(64), label: "AB-X777" };
  const ref = "c".repeat(64);
  const downloads: string[] = [];
  await page.route(origin + "/api/public/portal-direct", async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "calendar")
      return route.fulfill({
        json: {
          from: body.from,
          until: body.until,
          properties: [{ ref: property.ref, guideStatus: "ready", nights: {} }],
        },
      });
    if (body.action === "statement") {
      expect(body).toEqual({ action: "statement", ref, code, cpf: "52998224725" });
      downloads.push(body.action);
      return route.fulfill({ body: "%PDF-1.7\n%%EOF", contentType: "application/pdf" });
    }
    expect(body.cpf).toBeUndefined();
    return route.fulfill({
      json: {
        code,
        ttl: 1800,
        calendarOnly: true,
        reviewing: false,
        properties: [property],
        reports: [{ ref, propertyRef: property.ref, label: property.label, competence: "2026-12" }],
      },
    });
  });
  await page.goto(origin + "/portal/" + code + "#" + "a".repeat(64), { waitUntil: "networkidle" });
  await expect(page.getByText("Calendário do Guia Stayo", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/senha|CPF|R\$/);
  await page.getByRole("button", { name: "Relatórios", exact: true }).click();
  await page.getByRole("button", { name: "Baixar PDF" }).click();
  const cpf = page.getByLabel("CPF do proprietário");
  await cpf.fill("00000000000");
  const submit = page.getByRole("button", { name: "Confirmar e baixar" });
  await expect(submit).toBeDisabled();
  expect(downloads).toEqual([]);
  await cpf.fill("52998224725");
  const finished = page.waitForEvent("download");
  await submit.click();
  expect((await finished).suggestedFilename()).toBe("Stayo-2026-12.pdf");
  expect(downloads).toEqual(["statement"]);
  expect(calls).toEqual([]);
});
