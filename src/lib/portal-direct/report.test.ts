import { decodePDFRawStream, PDFDocument, PDFRawStream } from "pdf-lib";
import { expect, it } from "vitest";
import { ownerMonthProjection } from "../owner-workspace";
import { publishedMonths, renderPublishedMonth } from "./report.server";

const id = "44e815be-65fd-483f-9ea4-e09e55b18d72";
const code = "IMP-54321";
const period = "2026-10";
const month = ownerMonthProjection(
  period,
  20,
  [
    {
      id: "1236b383-61bd-4a82-87a7-05239c8be546",
      reservation_code: "NUNCA-RESERVA",
      channel: "direta",
      guest_name: "NUNCA-HOSPEDE",
      guest_cpf: "12345678901",
      checkin_date: "2026-10-30",
      checkout_date: "2026-11-02",
      payout_flow: "stayo",
      gross_cents: 245001,
      cleaning_cents: 25000,
      platform_fee_cents: 0,
      owner_direct_cents: 0,
    },
  ],
  [{ occurred_on: "2026-10-10", charged_to_owner: true, amount_cents: 309 }],
  [{ competence: period, amount_cents: 70000 }],
);
const empty = ownerMonthProjection("2026-11", 20, [], [], []);
const snapshot = {
  implementationId: id,
  code,
  publishedAt: "2026-12-01T01:10:00.000Z",
  propertyName: "NUNCA-PROPRIEDADE",
  situation: "operacao",
  fee: 20,
  months: [month, empty],
  history: [{ title: "NUNCA-HISTORICO" }],
};

async function readText(pdf: Uint8Array) {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  expect(doc.getAuthor()).toBeUndefined();
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getPages()[0]?.node.Annots()?.size() ?? 0).toBe(0);
  const streams = doc.context
    .enumerateIndirectObjects()
    .flatMap(([, entry]) =>
      entry instanceof PDFRawStream
        ? [new TextDecoder().decode(decodePDFRawStream(entry).decode())]
        : [],
    );
  return [...streams.join("\n").matchAll(/<([a-fA-F0-9]+)> Tj/g)]
    .map(([, hex]) => String.fromCharCode(...hex!.match(/../g)!.map((v) => parseInt(v, 16))))
    .join("\n");
}

it("lista apenas competências fechadas, em ordem decrescente, sem dados financeiros", () => {
  expect(publishedMonths(snapshot, id, code)).toEqual(["2026-11", period]);
  expect(
    publishedMonths({ ...snapshot, months: [empty, { ...month, balance: null }] }, id, code),
  ).toEqual(["2026-11"]);
});

it("apresenta centavos publicados sem recalcular, sem bruto inventado nem dados pessoais", async () => {
  const pdf = await renderPublishedMonth(snapshot, id, code, period);
  const content = await readText(pdf);
  expect(content).toContain("10/2026");
  expect(content).toContain("30/11/2026");
  expect(content).toContain("Total do proprietário nas reservas\nR$ 1.760,01");
  expect(content).toContain("Despesas do proprietário\nR$ 3,09");
  expect(content).toContain("Já repassado pela Stayo\nR$ 700,00");
  expect(content).toContain("Saldo a repassar\nR$ 1.056,92");
  expect(content).not.toMatch(/NUNCA|12345678901|CPF|bruto|2\.450,01|^11\/2026$/m);
  expect(content).not.toMatch(/limpeza|enxoval|250,00|2\.200,01|Airbnb/i);
  expect(content).not.toContain(id);
  expect(content).not.toContain(month.reservations[0]!.id);
  const changed = {
    ...snapshot,
    propertyName: "Outro nome",
    history: [],
    months: [
      {
        ...month,
        reservations: [
          { ...month.reservations[0], guestName: "Outro nome", cpfMasked: null, notes: "Privado" },
        ],
      },
    ],
  };
  expect(await renderPublishedMonth(changed, id, code, period)).toEqual(pdf);
});

it("mostra os recebimentos publicados sem atribuir o saldo de outros canais ao Airbnb", async () => {
  // O portal lê apenas estes escalares, sem a lista de reservas.
  const totals = {
    competence: period,
    total: 100000,
    ownerTotal: 74800,
    airbnbReceived: 41000,
    expenses: 0,
    transferred: 10000,
    closingAmount: 30000,
    balance: 20000,
  };
  const content = await readText(
    await renderPublishedMonth({ ...snapshot, months: [totals] }, id, code, period),
  );
  expect(content).toContain("Total do proprietário nas reservas\nR$ 748,00");
  expect(content).toContain("Já recebido via Airbnb\nR$ 410,00");
  expect(content).toContain("Saldo antes dos repasses da Stayo\nR$ 300,00");
  expect(content).toContain("Já repassado pela Stayo\nR$ 100,00");
  expect(content).toContain("Saldo a repassar\nR$ 200,00");
  expect(content).not.toMatch(/limpeza|enxoval|252,00|448,00|%|Despesas/i);
});

it("respeita um saldo a compensar e mantém um zero legítimo no mês escolhido", async () => {
  const adjusted = {
    ...snapshot,
    months: [month, { ...empty, expenses: 20, closingAmount: -20, balance: -20 }],
  };
  const content = await readText(await renderPublishedMonth(adjusted, id, code, empty.competence));
  expect(content).toContain("Saldo a compensar\n-R$ 0,20");
  expect(content).toContain("Total do proprietário nas reservas\nR$ 0,00");
  expect(content).not.toContain("2.200,01");
});

it.each([
  { balance: null },
  { total: -1 },
  { ownerTotal: 0.1 },
  { closingAmount: undefined },
  { expenses: "100" },
  { transferred: Number.MAX_SAFE_INTEGER + 1 },
  { airbnbReceived: null },
  { reservations: [{ ...month.reservations[0], identityPending: true }] },
  { reservations: [{ ...month.reservations[0], checkin: "2026-11-03" }] },
  { reservations: null },
])("não libera totais inválidos ou competência pendente %#", async (change) => {
  const data = { ...snapshot, months: [{ ...month, ...change }] };
  expect(publishedMonths(data, id, code)).toEqual([]);
  await expect(renderPublishedMonth(data, id, code, period)).rejects.toThrow(
    "Relatório indisponível",
  );
});

it("recusa mês inexistente, duplicado ou fora de calendário", async () => {
  const data = {
    ...snapshot,
    months: [month, { ...month, balance: null }, empty, { ...empty, competence: "2026-13" }],
  };
  expect(publishedMonths(data, id, code)).toEqual(["2026-11"]);
  for (const key of [period, "2026-12", "2026-13", "2026-1", "2026-11\n"])
    await expect(renderPublishedMonth(data, id, code, key)).rejects.toThrow(
      "Relatório indisponível",
    );
});

it("exige os dois identificadores da ficha e uma publicação reconhecível", async () => {
  for (const data of [
    null,
    {},
    { ...snapshot, implementationId: crypto.randomUUID() },
    { ...snapshot, code: "IMP-00020" },
    { ...snapshot, publishedAt: "inválido" },
  ]) {
    expect(publishedMonths(data, id, code)).toEqual([]);
    await expect(renderPublishedMonth(data, id, code, period)).rejects.toThrow(
      "Relatório indisponível",
    );
  }
  const invalidCode = "NUNCA-CPF";
  expect(publishedMonths({ ...snapshot, code: invalidCode }, id, invalidCode)).toEqual([]);
});
