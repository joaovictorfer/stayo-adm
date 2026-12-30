import { test, expect } from "@playwright/test";

const id = "11111111-1111-4111-8111-111111111111";
const base = {
  implementation_id: id,
  payout_flow: "stayo",
  owner_direct_cents: 0,
  manual_amounts: [],
  updated_at: "2026-12-01T00:00:00.000Z",
  central_reservation_id: "22222222-2222-4222-8222-222222222222",
  notes: "[finance-contract:finance-v1.2.0-2026-12-08]",
  guest_name: "Titular de teste",
  guest_cpf: null,
};

test.use({ serviceWorkers: "block" });
test("Repasses • revisão móvel explica a estimativa e preserva o bloqueio", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90000);
  const writes: string[] = [];
  const tables = {
    implementation_projects: [
      {
        id,
        code: "IMP-TEST",
        nickname: "Imóvel demonstração",
        status: "ativo",
        owner_id: id,
        core_property_id: id,
      },
    ],
    implementation_contract_conditions: { administration_fee: 20, payout_mode: "day10_report" },
    payout_statement_rows: [
      {
        ...base,
        id: "1",
        reservation_code: "TEST-01",
        checkin_date: "2026-12-01",
        checkout_date: "2026-12-04",
        channel: "direta",
        gross_cents: 150000,
        cleaning_cents: 10000,
        platform_fee_cents: 0,
        missing_amounts: ["platform_fee", "identity_pending"],
      },
      {
        ...base,
        id: "2",
        central_reservation_id: id,
        reservation_code: "TEST-02",
        checkin_date: "2026-12-10",
        checkout_date: "2026-12-14",
        channel: "airbnb",
        gross_cents: 320000,
        cleaning_cents: 30000,
        platform_fee_cents: 40000,
        missing_amounts: [],
      },
    ],
    property_expenses: [],
    payout_transfers: [],
  };
  // Only replace the local test adapter. No application route, remote API or financial mutation is mocked as successful.
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === "/src/lib/stayo-central/payout-audit.functions.ts")
      return route.fulfill({
        contentType: "application/javascript",
        body: `export const readPayoutAudit=async()=>[{implementationId:"${id}",state:"review",expected:2,matched:2,missing:0,balance:312000,issues:["Conferir titular"],flowPending:true,sourceMismatch:false,manual:0,reportReady:false,dueDay10:true,toConfirm:[],cancellations:[{code:"RSV-30001",arrival:"2026-12-05",departure:"2026-12-07",state:"available"}],receipts:[{id:"2",updated_at:"2026-12-01T00:00:00.000Z",revision:0,limit:200000,allowCredit:true}],unknownIds:["2"]}];export const confirmPayoutFlow=async()=>{throw Error("unexpected mutation")};export const recordPayoutReceipt=confirmPayoutFlow,setPayoutTracking=confirmPayoutFlow,readPayoutTracking=async()=>({latest:null,previous:null,enrolled:[]});`,
      });
    if (url.pathname === "/src/lib/stayo-central/payout-catalog.functions.ts")
      return route.fulfill({
        contentType: "application/javascript",
        body: `export const readPayoutCatalog=async()=>({ready:${JSON.stringify(tables.implementation_projects)},review:[],activeCount:1});`,
      });
    if (url.pathname === "/src/lib/api/supabase-client.ts")
      return route.fulfill({
        contentType: "application/javascript",
        body: `
      const data=${JSON.stringify(tables)};
      export const isSupabaseConfigured=()=>false,isLocalAdminSandbox=()=>true,getSupabasePublicBrowserClient=()=>null;
      export const getSupabaseBrowserClient=()=>({from(table){
        const rows=data[table]??[];
        const q={select(){return q},eq(){return q},in(){return q},gte(){return q},lte(){return q},order(){return q},maybeSingle(){return q},
          then(resolve){ resolve({data:rows,error:null,count:rows.length}); }};
        return q;
      }});
    `,
      });
    if (request.method() !== "GET" || /^\/(auth|rest|api|_serverFn)\//.test(url.pathname)) {
      if (request.method() !== "GET") writes.push(url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto("/financeiro/repasses?imovel=" + id + "&mes=2026-12");
  const monthly = page.locator(".pr-review");
  await expect(monthly).toBeVisible({ timeout: 30000 });
  await expect(monthly.locator(".pr-total")).toHaveText("R$ 3.120,00");
  await expect(monthly.getByText("Em revisão", { exact: true })).toBeVisible();
  await expect(page.getByText("Gerar Pix")).toHaveCount(0);
  const direct = monthly.locator(".pr-row").first();
  await expect(direct.locator(":scope > summary")).toContainText("R$ 1.120,00");
  await expect(direct.locator(":scope > summary")).toContainText("Se a taxa for zero");
  await expect(direct.locator(":scope > summary")).toContainText("Direta");
  await expect(direct.locator(":scope > summary")).toContainText("R$ 280,00");
  await expect(direct.locator(":scope > summary")).not.toContainText("Bruto");
  await expect(monthly.locator(".pr-row").last().locator(":scope > summary")).toContainText(
    "Airbnb",
  );
  await expect(monthly.locator(".pr-row").last().locator(".pr-platform")).toContainText("Pendente");
  await expect(
    monthly.locator(".pr-totals > div").filter({ hasText: "Já recebido" }),
  ).toContainText("A conferir");
  await expect(direct.getByText("Limpeza e enxoval", { exact: true })).toBeHidden();
  const widths = [320, 375, 390, 430, 768, 1280];
  for (const expanded of [false, true]) {
    if (expanded) {
      await direct.locator(":scope > summary").click();
      await monthly.getByText("Como chegamos ao valor").click();
      await expect(direct.getByText("A conferir", { exact: true })).toBeVisible();
      await expect(direct.getByText("Revisar valores")).toBeVisible();
      await expect(direct.getByText("Extras e observações")).toBeVisible();
      await expect(direct.getByText("Limpeza e enxoval", { exact: true })).toBeVisible();
      await direct.getByRole("button", { name: "Revisar valores" }).click();
      const editor = page.getByRole("dialog");
      const cleaning = editor.locator("details input");
      await expect(cleaning).toBeHidden();
      await editor.getByText("Limpeza e enxoval", { exact: true }).click();
      await expect(cleaning).toBeVisible();
      await cleaning.fill("250,00");
      await editor.locator('input[inputmode="decimal"]').nth(2).fill("0");
      await expect(editor.getByText("R$ 1.250,00", { exact: true })).toBeVisible();
      await expect(editor.getByText("R$ 1.000,00", { exact: true })).toBeVisible();
      await editor.getByPlaceholder("Informe ao menos 5 caracteres").fill("Extrato de teste");
      await editor.getByRole("button", { name: "Conferir valores" }).click();
      await expect(editor.getByText(/reserva do ADM/)).toBeVisible();
      const salvar = editor.getByRole("button", { name: "Salvar na reserva" });
      const confirmar = editor.getByPlaceholder("Digite novamente");
      await confirmar.nth(0).fill("249,99");
      await confirmar.nth(1).fill("0");
      await expect(salvar).toBeDisabled();
      await confirmar.nth(0).fill("250,00");
      await expect(salvar).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
      await expect(direct.getByRole("button", { name: /Excluir lançamento/ })).toHaveCount(0);
    }
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const over = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            ".pr-workspace, .pr-row, .pr-share, .pr-line,.pr-period,.pr-summary,.payout-filters",
          ),
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
      );
      expect(over, "largura " + width).toEqual([]);
    }
  }
  await monthly.locator(".pr-row").last().locator(":scope > summary").click();
  await expect(monthly.locator(".pr-row").last().getByText("Revisar valores")).toBeVisible();
  const received = monthly.locator(".pr-receipt").last();
  await received.locator(":scope > summary").click();
  await received.getByRole("button", { name: "Plataforma pagou parte" }).click();
  await received.getByLabel("Já recebido pelo proprietário", { exact: true }).fill("650,00");
  await expect(received.locator(".pr-receipt-total")).toContainText("1.350,00");
  await received.getByLabel("Confirmar valor recebido", { exact: true }).fill("650,01");
  await received
    .getByPlaceholder("Fonte da conferência, sem dados pessoais")
    .fill("Extrato simulado");
  await expect(received.getByRole("button", { name: "Salvar sem pagar" })).toBeDisabled();
  await received.getByLabel("Confirmar valor recebido", { exact: true }).fill("650,00");
  await expect(received.getByRole("button", { name: "Salvar sem pagar" })).toBeEnabled();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await received.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "recebimento " + width,
    ).toBe(true);
  }
  await received.getByRole("button", { name: "Plataforma pagou tudo" }).click();
  await expect(received.locator(".pr-receipt-total")).toContainText("R$ 0,00");
  await received.getByRole("button", { name: "Stayo repassa tudo" }).click();
  await expect(received.locator(".pr-receipt-total")).toContainText("R$ 2.000,00");
  await monthly.getByText(/Cancelamentos do Guia/).click();
  await monthly.getByRole("button", { name: "Lançar multa", exact: true }).click();
  const penalty = page.getByRole("dialog");
  await expect(penalty.getByText(/RSV-30001/)).toBeVisible();
  await expect(penalty.getByText(/Entrada prevista em 05\/12\/2026/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(penalty).toHaveCount(0);
  await direct.getByText("Extras e observações").click();
  await expect(page.getByRole("dialog").getByText("Ajustar fechamento")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Todos os imóveis", exact: true }).click();
  const list = page.getByRole("region", { name: "Fechamento por imóvel" });
  await expect(list.locator(".pa-row")).toContainText("2 de 2 no ADM");
  await expect(list.locator(".pa-row")).toContainText("Estimativa");
  await expect(list.getByText(/Preparar relatórios/)).toHaveCount(0);
  await list.getByRole("button", { name: /Prontos/ }).click();
  await expect(list.locator(".pa-row")).toHaveCount(0);
  await list.getByRole("button", { name: /Conferir 1/ }).click();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const over = await list.evaluate((el) =>
      [document.documentElement, el, ...el.querySelectorAll(".pa-row,.pa-tabs,.pa-tools,.pa-head")]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.className),
    );
    expect(over, "lista " + width).toEqual([]);
  }
  await list.locator(".pa-row").click();
  await expect(monthly).toBeVisible();
  await expect(page).toHaveURL(/mes=2026-12/);
  // Zero enviado para classificação ainda não é uma taxa confirmada.
  const pending = tables.payout_statement_rows[0];
  pending.cleaning_cents = 0;
  pending.missing_amounts = ["classify:cleaning", "classify:platform_fee"];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/financeiro/repasses?imovel=" + id + "&mes=2026-12");
  await direct.locator(":scope > summary").click();
  await direct.getByRole("button", { name: "Revisar valores" }).click();
  const review = page.getByRole("dialog");
  await review.locator("details summary").click();
  const amounts = review.locator('input[inputmode="decimal"]');
  await expect(amounts.nth(1)).toHaveValue("");
  await expect(amounts.nth(2)).toHaveValue("");
  await review.getByPlaceholder("Informe ao menos 5 caracteres").fill("Conferido no extrato");
  const next = review.getByRole("button", { name: "Conferir valores" });
  await amounts.nth(1).fill("250");
  await expect(next).toBeDisabled();
  await amounts.nth(2).fill("0");
  await expect(next).toBeEnabled();
  await expect(review.getByText("R$ 1.000,00", { exact: true })).toBeVisible();
  await next.click();
  await expect(review.getByPlaceholder("Digite novamente")).toHaveCount(2);
  await expect(review.getByRole("button", { name: "Salvar na reserva" })).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(writes).toEqual([]);
});
