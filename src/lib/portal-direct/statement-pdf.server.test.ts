import { decodePDFRawStream, PDFDocument, PDFRawStream } from "pdf-lib";
import { expect, it } from "vitest";
import type { StatementItem } from "./statement-contract";
import { renderStatement } from "./statement-pdf.server";

const published = "2026-12-02T01:05:00Z";
const render = (items: StatementItem[]) => renderStatement("AA-B101", "2026-11", published, items);
const make = (
  kind: StatementItem["kind"],
  amount: number,
  label = "Referência",
): StatementItem => ({
  id: crypto.randomUUID(),
  date: kind === "transfer" ? "2026-12-01" : "2026-11-28",
  kind,
  amount,
  label,
});

async function read(items: StatementItem[]) {
  const doc = await PDFDocument.load(await render(items), { updateMetadata: false });
  expect(doc.getAuthor()).toBeUndefined();
  expect(doc.getPages().every((page) => !page.node.Annots()?.size())).toBe(true);
  const content = doc.context
    .enumerateIndirectObjects()
    .flatMap(([, entry]) =>
      entry instanceof PDFRawStream
        ? [new TextDecoder().decode(decodePDFRawStream(entry).decode())]
        : [],
    )
    .join("\n");
  const text = [...content.matchAll(/<([a-fA-F0-9]+)> Tj/g)]
    .map(([, hex]) => String.fromCharCode(...hex!.match(/../g)!.map((v) => parseInt(v, 16))))
    .join("\n");
  return { text, pages: doc.getPageCount() };
}

it("separa ganhos, previsão, repasse e pagamento direto sem revelar os identificadores", async () => {
  const items = [
    make("forecast", 110000, "Estadia prevista"),
    make("earning", 260030, "Líquido da estadia"),
    make("airbnb", 40000),
    make("deduction", 1031),
    make("transfer", 100000),
  ];
  const { text, pages } = await read(items);
  expect(pages).toBe(1);
  expect(text).toContain("Imóvel AA-B101");
  expect(text).toContain("11/2026");
  expect(text).toContain("Publicado em 01/12/2026");
  expect(text).toContain("Ganhos apurados\nR$ 2.600,30");
  expect(text).toContain("Já recebido diretamente da Airbnb\nR$ 400,00");
  expect(text).toContain("Já repassado pela Stayo\nR$ 1.000,00");
  expect(text).toContain("Saldo a repassar\nR$ 1.189,99");
  expect(text).toContain("Ganhos previstos, fora do saldo\nR$ 1.100,00");
  expect(text).toContain("28/11/2026\nGanho apurado\nR$ 2.600,30\nLíquido da estadia");
  expect(text).toContain("01/12/2026\nRepasse da Stayo");
  expect(text).toContain("não efetua nem comprova pagamentos");
  for (const item of items) expect(text).not.toContain(item.id);
});

it("mostra compensação sem transformar saldo negativo em repasse", async () => {
  const { text } = await read([make("deduction", 25)]);
  expect(text).toContain("Saldo a compensar\n-R$ 0,25");
});

it("preserva os 80 itens, incluindo descrições sem espaços e os centavos dos totais", async () => {
  const items = Array.from({ length: 80 }, () => make("earning", 999999999, "W".repeat(70)));
  const { text, pages } = await read(items);
  expect(pages).toBeGreaterThan(1);
  expect(text).toContain("Saldo a repassar\nR$ 799.999.999,20");
  expect(text.match(/GANHOS APURADOS/gi)).toHaveLength(1);
  expect(text.match(/R\$ 9\.999\.999,99/g)).toHaveLength(80);
  expect(text.match(/W/g)).toHaveLength(80 * 70);
  expect(text.match(/LANÇAMENTOS APROVADOS/g)).toHaveLength(pages);
  for (let i = 1; i <= pages; i++) expect(text).toContain(i + " / " + pages);
});

it("recusa mês inválido, identificador interno, lista vazia e campos privados", async () => {
  const item = make("earning", 10000);
  await expect(render([])).rejects.toThrow();
  await expect(renderStatement("AA-B101", "2026-13", published, [item])).rejects.toThrow();
  await expect(renderStatement(item.id, "2026-11", published, [item])).rejects.toThrow();
  const privateItem = { ...item, notes: "Privado" };
  await expect(render([privateItem])).rejects.toThrow();
});

it("previsão sozinha não exibe saldo zero como quitação", async () => {
  const { text } = await read([make("forecast", 95000)]);
  expect(text).toContain("Em apuração");
  expect(text).toContain("R$ 950,00");
  expect(text).not.toContain("R$ 0,00");
});

it("separa parcelas da mesma estadia sem contar duas vezes o crédito recebido fora da plataforma", async () => {
  const items = [
    make("earning", 130000),
    make("earning", 87000),
    make("airbnb", 130000),
    make("outside", 60000),
  ];
  const { text } = await read(items);
  expect(text).toContain("Ganhos apurados\nR$ 2.170,00");
  expect(text).toContain("Já recebido fora da plataforma\nR$ 600,00");
  expect(text).toContain("Saldo a repassar\nR$ 270,00");
  await expect(render([...items, make("pending", 33333)])).rejects.toThrow();
});
