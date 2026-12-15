// Execute after a local build. No app route is opened. The browser receives
// only bundled components, synthetic data and local CSS, with network denied.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const assets = ".output/public/assets";
const stylesheet = readdirSync(assets).find((name) => /^styles-.*\.css$/.test(name));
assert.ok(stylesheet, "Run a local build first");
const css = readFileSync(assets + "/" + stylesheet, "utf8").replace(/@import[^;]+;/g, "");
const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {OperationalCalendar} from '@/components/admin/OperationalCalendar';
import {ReservationPreparation} from '@/components/admin/ReservationPreparation';
import {DashboardPayoutPanel} from '@/components/admin/DashboardPayoutPanel';
import {AppPropertyLinkCard} from '@/components/implantacao/ficha/AppPropertyLinkCard';
import {ConsolidatedReportDialog} from '@/components/financeiro/ConsolidatedReportDialog';
import {Route as cleaning} from '@/routes/operacao.limpeza';
import {Route as operations} from '@/routes/operacao.index';
const Cleaning=cleaning.component;
const Operations=operations.component;
const row={id:"local",code:"IMP-TESTE",nickname:"Unidade sintética",corePropertyId:"core",core_property_id:"core"};
const client = new QueryClient({defaultOptions:{queries:{retryDelay:10}}});
window.refreshScope = () => {void client.invalidateQueries({queryKey:["c1-review"]})};
function Fixture(){
  const [show,set] = React.useState(false);window.openReport=()=>set(true);
  return <QueryClientProvider client={client}>
    <main className="space-y-5 p-4">
      <section id="link"><AppPropertyLinkCard implementation={row}/></section>
      <section id="checklist"><ReservationPreparation implementationId="local" reservationId="stay"/></section>
      <section id="operations"><Operations/></section>
      <section id="calendar"><OperationalCalendar/></section>
      <section id="cleaning"><Cleaning/></section>
      <section id="payout"><DashboardPayoutPanel properties={[row]} covers={{}}/></section>
    </main>
    {show && <ConsolidatedReportDialog open onOpenChange={()=>set(false)} properties={[row,{...row,id:"free",code:"IMP-OK",core_property_id:"free",nickname:"Outra unidade"}]} initialMonth="2026-12" initialIds={["local","free"]}/>}
  </QueryClientProvider>
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;
const sources = `
export const useAuthSession=()=>({status:"authenticated",profile:{active:true,id:"fixture"}});
window.mode='pending';
const blocked={active:true,implementation_ids:["local","other"],core_property_ids:["core","other-core"],reservation_ids:["stay"],task_ids:[],central_reservation_ids:[]};
const off={active:false,implementation_ids:[],core_property_ids:[],reservation_ids:[],task_ids:[],central_reservation_ids:[]};
export const getCurrentReviewScope=async()=>{
 if(window.mode==='pending') await (window.ready??=new Promise(resolve=>window.release=resolve));
 if(window.mode==='error') throw new Error('Simulação');
 return window.mode==='blocked'?blocked:off;
};
export const getFinancialReviewScope=getCurrentReviewScope;
const forbid=()=>{window.effects++;throw new Error("Unexpected side effect")};
window.effects=0;
export const createFileRoute=()=>x=>x, Link=({children})=>children,useServerFn=f=>f;
export const SyncUpcomingButton=()=>null,OpTaskDialog=()=>null,CleanPropertyDialog=()=>null,OpTaskExecution=()=>null,ReservationArrivalSheet=()=>null;
const property={id:"local",code:"IMP-TESTE",property:"Unidade sintética",status:{state:"pronto"},next:null};
const query=(name,initialData)=>()=>({queryKey:[name],enabled:false,initialData});
export const cleaningBoardQuery=query("cleaning",{rows:[property],open:[]}),opStaffQuery=query("staff",[]),preparationQuery=query("checklist",[]),opMovementsQuery=query("movements",[]),operationalCalendarQuery=query("calendar",{stays:[],tasks:[]});
export const useBoardTasks=()=>({rows:[],pending:false}),kindLabel={},taskDone=()=>false;
export const listImplementationCoverUrls=async()=>({});
const rows={data:[],error:null,select:()=>rows,in:()=>rows,eq:()=>rows,gte:()=>rows,lte:()=>rows};
export const supabase={from:()=>rows},getSupabaseBrowserClient=()=>supabase;
export const checkFinancialSelection=forbid,checkReviewSelection=forbid,toggleReservationPreparation=forbid,assignRoutine=forbid,markDirty=forbid,scheduleCleaning=forbid,syncCentralReservations=forbid,downloadConsolidatedPayoutPdfs=forbid,payoutPdfDocument=forbid,payoutPdfBalance=forbid,payoutPdfSplit=forbid,appLinkAvailability=forbid,searchAppProperties=forbid,linkAppProperty=forbid;
`;
const out = await build({
  stdin: { contents: fixture, resolveDir: process.cwd(), loader: "jsx" },
  alias: { "@": process.cwd() + "/src" },
  write: false,
  bundle: true,
  define: { "process.env.NODE_ENV": '"production"' },
  jsx: "automatic",
  plugins: [
    {
      name: "offline",
      setup(b) {
        b.onResolve(
          {
            filter:
              /(?:\/(?:op-calendar-api|op-cleaning-api|op-movements-api|op-execution|property-link\.functions|sync\.functions|reservation-preparation-api|implementation-covers|core-client|supabase-client|supabase\/client|c1-review-client|auth\/session|payout-download|payout-pdf|SyncUpcomingButton|TaskBoard|CleanPropertyDialog|OpTaskDialog|OpTaskExecution|ReservationArrivalSheet)|^@tanstack\/(?:react-start|react-router))$/,
          },
          () => ({ path: "fixtures", namespace: "offline" }),
        );
        b.onLoad({ filter: /.*/, namespace: "offline" }, () => ({ contents: sources }));
      },
    },
  ],
});
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const external = [];
  await context.route("**/*", (route) => {
    external.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  await page.setContent('<!DOCTYPE html><meta charset="utf-8"><div id="root"></div>');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: out.outputFiles[0].text });
  const check = async (phase) => {
    const forms = ["link", "checklist", "operations", "calendar", "cleaning", "payout"];
    for (const id of forms)
      await page
        .locator("#" + id)
        .getByText(phase === "pending" ? /Conferindo vínculos/ : /Alterações indisponíveis/)
        .first()
        .waitFor();
    assert.equal(
      await page
        .locator("#link")
        .getByText(/Vinculado ao APP|Vínculo em revisão/)
        .count(),
      0,
    );
    assert.equal(await page.locator("#checklist button[aria-pressed]:disabled").count(), 5);
    assert.equal(
      await page.locator("#cleaning").getByText("Marcar limpo", { exact: true }).isDisabled(),
      true,
    );
    assert.equal(await page.locator("#calendar").getByText("Pronto", { exact: true }).count(), 0);
    assert.equal(await page.locator("#cleaning").getByText("Unidade sintética").count(), 1);
    for (const width of [375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        (ids) =>
          ids.filter((id) => {
            const el = document.getElementById(id);
            return el.scrollWidth > el.clientWidth + 1;
          }),
        forms,
      );
      assert.deepEqual(overflow, [], phase + " overflow at " + width + ": " + overflow);
    }
  };
  await check("pending");
  await page.locator("#operations").getByRole("tab", { name: "Painel de imóveis" }).click();
  await check("pending");
  assert.ok(
    await page.locator("#operations").getByText("Marcar limpo", { exact: true }).isDisabled(),
  );
  await page.evaluate(() => {
    window.mode = "error";
    window.release();
  });
  await check("error");
  await page.evaluate(() => {
    window.mode = "off";
  });
  await page.locator("#link").getByText("Tentar novamente").click();
  await page.locator("#link").getByText("Vinculado ao APP").waitFor();
  assert.equal(await page.locator("#checklist button[aria-pressed]:enabled").count(), 5);
  await page.evaluate(() => {
    window.mode = "error";
    window.refreshScope();
  });
  await check("error");
  await page.evaluate(() => window.openReport());
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Tentar novamente").waitFor();
  for (const width of [375, 390, 430, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "report overflow " + width,
    );
    for (const pattern of [/Gerar PDF/, /Importar reservas/])
      assert.ok(await dialog.getByRole("button", { name: pattern }).isDisabled());
  }
  await page.evaluate(() => {
    window.mode = "blocked";
  });
  await dialog.getByText("Tentar novamente").click();
  const reason = dialog.getByText(/Para emitir os relatórios/);
  await reason.waitFor();
  assert.match(await reason.innerText(), /Unidade sintética/);
  assert.doesNotMatch(await reason.innerText(), /Outra unidade/);
  assert.ok(await dialog.getByRole("button", { name: /Gerar PDF/ }).isDisabled());
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  assert.equal(await page.evaluate(() => window.effects), 0);
  console.log(
    "OK · Chromium 375/390/430/768/1440 · link, preparation, operations, calendar, cleaning, dashboard and mixed report. No requests or mutations.",
  );
} finally {
  await browser.close();
}
