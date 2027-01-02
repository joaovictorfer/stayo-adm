import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { MonthForm, MonthSource } from "../src/lib/payout-month-document";

const id = "11111111-1111-4111-8111-111111111111";
const month = "2026-12";
const booking = {
  id: "22222222-2222-4222-8222-222222222222",
  origin: "33333333-3333-4333-8333-333333333333",
  parent: null,
  item: false,
  revision: "2026-12-30T12:00:00.000Z",
  code: "RSV-900001",
  channel: "airbnb",
  arrival: "2026-12-30",
  departure: "2027-01-03",
  pct: null,
  gross: 100000,
  cleaning: 10000,
  platform: 0,
  netted: false,
  direct: 0,
  fixed: false,
  excluded: false,
  issues: [],
  pendingIdentity: false,
  locked: false,
};
const source: MonthSource = {
  implementationId: id,
  month,
  property: "Imóvel de teste",
  owner: "44444444-4444-4444-8444-444444444444",
  core: "55555555-5555-4555-8555-555555555555",
  status: "ativo",
  fee: 20,
  mode: "day10_report",
  rows: [booking],
  expenses: [],
  transfers: [],
  pixOpen: false,
};
const form: MonthForm = {
  fee: source.fee,
  reason: "",
  rows: [
    {
      id: booking.id,
      gross: booking.gross,
      cleaning: booking.cleaning,
      platform: booking.platform,
      received: booking.direct,
      extra: 0,
      checked: false,
      exclude: false,
    },
  ],
};
const draft = {
  source,
  form,
  revision: 1,
  basis: "a".repeat(64),
  report: null,
  changed: false,
  protected: false,
  versions: [],
  suggestion: null,
  ledger: { expenses: [], transfers: [] },
};
const tables = {
  implementation_projects: [
    {
      id,
      code: "IMP-TEST",
      nickname: source.property,
      status: source.status,
      owner_id: source.owner,
      core_property_id: source.core,
    },
  ],
  implementation_contract_conditions: { administration_fee: source.fee, payout_mode: source.mode },
  payout_statement_rows: [
    {
      id: booking.id,
      implementation_id: id,
      central_reservation_id: booking.origin,
      reservation_code: booking.code,
      checkin_date: booking.arrival,
      checkout_date: booking.departure,
      updated_at: booking.revision,
      channel: booking.channel,
      payout_flow: "stayo",
      gross_cents: booking.gross,
      cleaning_cents: booking.cleaning,
      platform_fee_cents: booking.platform,
      owner_direct_cents: booking.direct,
      guest_name: "Titular de teste",
      guest_cpf: null,
      manual_amounts: [],
      missing_amounts: [],
      notes: "[finance-contract:finance-v1.2.0-2026-12-08]",
    },
  ],
  property_expenses: [],
  payout_transfers: [],
};

test.use({ serviceWorkers: "block", acceptDownloads: true });
test("Repasses: ocorrência bloqueia o fechamento e permite apenas o informe preliminar", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120000);
  const writes: string[] = [];
  await page.exposeFunction("unexpectedPayoutWrite", (name: string) => {
    writes.push(name);
    throw new Error("Gravação inesperada");
  });
  // Os binários da marca ficam fora do Git. Use arquivos locais somente neste teste.
  const font = [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "C:/Windows/Fonts/arial.ttf",
  ].find(existsSync);
  if (!font) throw new Error("O teste de emissão requer uma fonte TTF local.");
  await page.route("**/*", async (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (request.method() !== "GET") {
      writes.push(pathname);
      return route.abort();
    }
    if (origin !== baseURL || /^\/(auth|rest|api|_serverFn)\//.test(pathname)) return route.abort();
    if (pathname.endsWith("/stayo-logo-white.png"))
      return route.fulfill({ path: "public/favicon.png", contentType: "image/png" });
    if (/\/payout-(figtree|outfit)\.ttf$/.test(pathname))
      return route.fulfill({ path: font, contentType: "font/ttf" });
    const module = (body: string) => route.fulfill({ contentType: "application/javascript", body });
    if (pathname === "/src/lib/payout-incident-import.functions.ts")
      return module(`
        export const getIncidentPreview = async ({data}) => [{
          implementationId:"${id}",month:"${month}",property:"Imóvel de teste",revision:0,basis:"b".repeat(64),
          codes:data.rows.map(r=>r.code),status:"ready",message:"1 novo registro."
        }];
        export const importIncidentDrafts = () => window.unexpectedPayoutWrite("importIncidentDrafts");`);
    if (pathname === "/src/lib/payout-month-document.functions.ts")
      return module(`
        export const getMonthDocument = async ({data}) => {
          if (data.implementationId !== "${id}" || data.month !== "${month}") throw Error("Mês incorreto");
          return ${JSON.stringify(draft)};
        };
        export const putMonthDocument = () => window.unexpectedPayoutWrite("putMonthDocument");
        export const getClosedDocument = async () => {throw Error("Mês sem versão fechada")};`);
    if (pathname === "/src/lib/stayo-central/payout-catalog.functions.ts")
      return module(`export const readPayoutCatalog = async () => ({
        ready: ${JSON.stringify(tables.implementation_projects)}, review: [], activeCount: 1
      });`);
    if (pathname === "/src/lib/stayo-central/payout-audit.functions.ts")
      return module(`
        export const readPayoutAudit = async () => [{
          implementationId: "${id}", state: "review", expected: 1, matched: 1, missing: 0,
          balance: 72000, issues: [], flowPending: false, sourceMismatch: false, manual: 0,
          reportReady: false, dueDay10: true, toConfirm: [], cancellations: [], receipts: [], unknownIds: [],
          documentStatus: {label: "Rascunho salvo", balance: null, closed: false}
        }];
        export const readPayoutTracking = async () => ({latest: null, previous: null, enrolled: []});
        export const confirmPayoutFlow = () => window.unexpectedPayoutWrite("confirmPayoutFlow");
        export const recordPayoutReceipt = () => window.unexpectedPayoutWrite("recordPayoutReceipt");
        export const setPayoutTracking = () => window.unexpectedPayoutWrite("setPayoutTracking");`);
    if (pathname === "/src/lib/api/supabase-client.ts")
      return module(`
        const data = ${JSON.stringify(tables)};
        export const isSupabaseConfigured = () => false, isLocalAdminSandbox = () => true;
        export const getSupabasePublicBrowserClient = () => null;
        export const getSupabaseBrowserClient = () => ({from(table) {
          const rows = data[table] ?? [];
          const read = () => query;
          const query = {
            select: read, eq: read, in: read, gte: read, lte: read, order: read, maybeSingle: read,
            then(resolve) { resolve({data: rows, error: null, count: rows.length}); }
          };
          return query;
        }});`);
    return route.continue();
  });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto(`/financeiro/repasses?mes=${month}`);
  await expect(page.getByRole("combobox", { name: "Imóveis", exact: true })).toBeEnabled({
    timeout: 60000,
  });
  await page
    .locator("summary")
    .filter({ hasText: "Ocorrências e reembolsos" })
    .click({ timeout: 60000 });
  const upload = page.getByLabel("Conferir arquivo de ocorrências");
  await expect(upload).toBeEnabled({ timeout: 60000 });
  const item = {
    implementationId: id,
    code: booking.code,
    arrival: booking.arrival,
    departure: booking.departure,
    date: booking.arrival,
    kind: "request",
    net: 100000,
    services: 10000,
    pct: 20,
    requested: 18000,
    posted: null,
    scheduled: null,
    batch: 72000,
    breakfasts: 1,
    lunches: 0,
    lights: 0,
    estimate: 5000,
    suspended: 0,
    destinationId: null,
    movedOn: null,
  };
  const choose = (rows: (typeof item)[]) =>
    upload.setInputFiles({
      name: "casos.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, rows })),
    });
  await choose([item, item]);
  await expect(page.getByText(/Não foi possível conferir o arquivo/)).toBeVisible();
  await choose([item]);
  await expect(page.getByText("1 novo registro.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Salvar 1 rascunho/ })).toBeEnabled();
  await expect(page.getByText("R$ 180,00", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.goto(`/financeiro/repasses?imovel=${id}&mes=${month}`);
  const editor = page.getByRole("region", { name: "Conferência do mês" });
  await expect(editor).toBeVisible({ timeout: 60000 });
  await expect(editor.getByRole("heading")).toHaveText("A repassar R$ 720,00");
  const close = editor.getByRole("button", { name: "Fechar mês", exact: true });
  const preview = editor.getByRole("button", { name: "PDF prévio", exact: true });
  await expect(close).toBeEnabled();
  await expect(preview).toBeEnabled();
  const summary = editor.locator("summary").filter({ hasText: "Ocorrências da reserva" });
  await summary.click();
  const incidents = summary.locator("..");
  await incidents.getByRole("button", { name: "Adicionar ocorrência" }).click();
  await incidents.getByLabel("Lançado pelo canal").fill("100");
  await incidents.getByLabel("Previsto pelo canal").fill("25");
  await expect(incidents).toContainText(/Redução simulada do proprietário\s*:?\s*R\$\s*100,00/);
  await expect(close).toBeDisabled();
  await expect(preview).toBeDisabled();
  for (const width of [375, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await incidents.evaluate((panel) =>
      [
        document.documentElement,
        ...document.querySelectorAll(".pr-workspace"),
        panel,
        ...panel.querySelectorAll("fieldset, label, select, button"),
      ]
        .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.tagName, el.className, el.scrollWidth, el.clientWidth]),
    );
    expect(overflow, "Largura de " + width + " px").toEqual([]);
  }
  const download = page.waitForEvent("download", { timeout: 20000 });
  await editor.getByRole("button", { name: "Baixar informe preliminar" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^Stayo-Ocorrencias-.+-2026-12-Previa\.pdf$/);
  expect(await file.failure()).toBeNull();
  const pdf = await PDFDocument.load(await readFile(await file.path()));
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getTitle()).toContain("Ocorrências de hospedagem");
  await expect(close).toBeDisabled();
  await expect(preview).toBeDisabled();
  expect(writes).toEqual([]);
});
