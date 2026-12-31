import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  readExpenseReceipts,
  saveExpenseReceipt,
  changeExpenseReceipt,
} from "./payout-expense-receipts.server";

vi.mock("pix-utils", () => ({ createStaticPix: vi.fn(), hasError: vi.fn() }));
const bank = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { storage: { from: () => bank } },
}));
const implementationId = "00000000-0000-4000-8000-000000000001";
const expenseId = "11111111-1111-4111-8111-111111111111";
const actor = "22222222-2222-4222-8222-222222222222";
const scope = { implementationId, month: "2026-12" };
const expectedOwnerId = "33333333-3333-4333-8333-333333333333";
const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const attachment = {
  ...scope,
  expectedOwnerId,
  expenseId,
  file: new File([png], "não-revelar.png"),
  share: false,
};
const now = "2026-12-25T12:00:00.000Z";
function setup() {
  const project = {
    id: implementationId,
    owner_id: "33333333-3333-4333-8333-333333333333",
    core_property_id: "44444444-4444-4444-8444-444444444444",
  };
  const entry = {
    id: expenseId,
    implementation_id: implementationId,
    occurred_on: "2026-12-23",
    amount_cents: 23000,
    charged_to_owner: true,
    created_at: now,
    category: "taxas",
    description: "Somente uso interno",
  };
  const rpc = vi.fn(async () => ({ data: true, error: null }));
  const from = vi.fn((table: string) => {
    const data = table === "property_expenses" ? [entry] : [project];
    return Object.assign(Promise.resolve({ data, error: null, count: data.length }), {
      eq() {
        return this;
      },
      select() {
        return this;
      },
      gte() {
        return this;
      },
      lte() {
        return this;
      },
      single: async () => ({ data: data[0], error: null }),
    });
  });
  const paths = new Set<string>();
  bank.upload
    .mockReset()
    .mockImplementation(async (path: string, _: Uint8Array, options: { upsert: boolean }) => {
      expect(options.upsert).toBe(false);
      if (paths.has(path)) return { error: { status: 409 } };
      paths.add(path);
      return { error: null, data: { path } };
    });
  const list = vi.fn(
    async (folder: string, { limit, offset }: { limit: number; offset: number }) => ({
      error: null,
      data: [...paths]
        .filter((path) => path.startsWith(folder + "/"))
        .slice(offset, offset + limit)
        .map((path) => ({ name: path.slice(folder.length + 1), created_at: now })),
    }),
  );
  const createSignedUrls = vi.fn(async (batch: string[], expires: number) => {
    expect(expires).toBe(300);
    return {
      error: null,
      data: batch.map((path, i) => ({
        path,
        error: null,
        signedUrl: "https://private.invalid/" + i,
      })),
    };
  });
  const client = {
    rpc,
    from,
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe("payout-receipts");
        return { list, createSignedUrls };
      },
    },
  } as unknown as Parameters<typeof readExpenseReceipts>[0];
  return {
    client,
    rpc,
    from,
    list,
    paths,
    createSignedUrls,
    project,
    entry,
    save: (overrides: Partial<typeof attachment> = {}) =>
      saveExpenseReceipt(client, actor, { ...attachment, ...overrides }),
    read: () => readExpenseReceipts(client, scope),
  };
}
describe("recibos privados de despesa", () => {
  it("restringe upload e leitura à equipe financeira antes de consultar o imóvel", async () => {
    const h = setup();
    h.rpc.mockResolvedValue({ data: false, error: null });
    await expect(h.save()).rejects.toThrow("restrito");
    await expect(h.read()).rejects.toThrow("restrito");
    expect(h.rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "finance"],
    });
    expect(h.from).not.toHaveBeenCalled();
    expect(bank.upload).not.toHaveBeenCalled();
  });
  it("nega a troca de imóvel, de competência ou de despesa", async () => {
    const h = setup();
    await expect(h.save({ expenseId: actor })).rejects.toThrow();
    await expect(h.save({ expectedOwnerId: actor })).rejects.toThrow();
    await expect(
      readExpenseReceipts(h.client, { ...scope, expectedOwnerId: actor }),
    ).rejects.toThrow();
    await expect(h.save({ month: "2026-11" })).rejects.toThrow();
    await expect(h.save({ implementationId: actor })).rejects.toThrow();
    expect(bank.upload).not.toHaveBeenCalled();
  });
  it("mantém um só original, registra autorização explícita e separa cada recibo", async () => {
    const h = setup();
    await Promise.all([h.save(), h.save()]);
    expect(h.paths.size).toBe(1);
    expect([...h.paths][0]).toMatch(/^expense-receipts\//);
    expect([...h.paths][0]).not.toMatch(/revelar|interno/);
    expect(await h.read()).toEqual([
      {
        expenseId,
        receiptId: expect.any(String),
        revision: 0,
        date: h.entry.occurred_on,
        amount: 23000,
        mime: "image/png",
        share: false,
        url: "https://private.invalid/0",
        createdAt: now,
      },
    ]);
    await h.save({ share: true });
    await h.save({ share: true });
    expect(h.paths.size).toBe(2);
    const doc = await PDFDocument.create();
    doc.addPage();
    await h.save({ file: new File([new Uint8Array(await doc.save())], "outro.png") });
    const rows = await h.read();
    expect(rows.map((x) => [x.mime, x.share])).toEqual([
      ["image/png", true],
      ["application/pdf", false],
    ]);
    expect(h.createSignedUrls.mock.calls.at(-1)?.[0]).toHaveLength(2);
    expect(
      h.createSignedUrls.mock.calls
        .flatMap(([names]) => names)
        .every((path) => !path.includes(".decision-")),
    ).toBe(true);
  });
  it("não autoriza o recibo interno de uma despesa paga pela Stayo", async () => {
    const h = setup();
    h.entry.charged_to_owner = false;
    await expect(h.save({ share: true })).rejects.toThrow();
    await h.save();
    expect(await h.read()).toMatchObject([{ share: false }]);
  });
  it("não reaproveita a autorização se o titular, imóvel ou lançamento mudou", async () => {
    const h = setup();
    await h.save({ share: true });
    for (const obj of [h.entry, h.project]) {
      for (const field of Object.keys(obj).filter(
        (k) => !["id", "implementation_id", "occurred_on"].includes(k),
      )) {
        const original = Reflect.get(obj, field);
        Reflect.set(obj, field, String(original) + "X");
        expect(await h.read()).toEqual([]);
        Reflect.set(obj, field, original);
      }
    }
    expect(h.createSignedUrls).not.toHaveBeenCalled();
  });
  it("uma falha após armazenar o arquivo não autoriza o anexo", async () => {
    const h = setup();
    bank.upload
      .mockImplementationOnce(async (path: string) => {
        h.paths.add(path);
        return { data: { path } };
      })
      .mockResolvedValueOnce({ error: { status: 503 } });
    await expect(h.save({ share: true })).rejects.toThrow();
    expect(await h.read()).toMatchObject([{ share: false }]);
    await h.save({ share: true });
    expect(await h.read()).toMatchObject([{ share: true }]);
  });
  it("pagina o mês e assina em lote, sem incluir marcadores de autorização ou caminhos estranhos", async () => {
    const h = setup();
    await h.save();
    const prefix = [...h.paths][0]!.split("_").slice(0, -1).join("_") + "_";
    for (let i = 0; i < 100; i++) h.paths.add(prefix + i.toString(16).padStart(64, "0") + ".pdf");
    h.paths.add(prefix + "incorreto.pdf");
    const rows = await h.read();
    expect(rows).toHaveLength(101);
    expect(h.list).toHaveBeenCalledTimes(2);
    expect(h.createSignedUrls.mock.calls.map(([paths]) => paths.length)).toEqual([100, 1]);
  });
  it("não devolve uma lista vazia quando a consulta ou assinatura é incompleta", async () => {
    const h = setup();
    await h.save();
    h.list.mockRejectedValueOnce(new Error("indisponível"));
    await expect(h.read()).rejects.toThrow();
    h.createSignedUrls.mockResolvedValueOnce({ error: null, data: [] });
    await expect(h.read()).rejects.toThrow();
  });
  it("recusa arquivo inválido, protegido e PDF com script antes da escrita", async () => {
    const h = setup();
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addJavaScript("teste", "void 0");
    for (const content of ["conteúdo", "%PDF-invalid", new Uint8Array(await doc.save())]) {
      await expect(h.save({ file: new File([content], "arquivo.pdf") })).rejects.toThrow();
    }
    expect(bank.upload).not.toHaveBeenCalled();
  });
});

it("retira ou reinsere um recibo salvo nas próximas vias, sem reenviar nem substituir o arquivo", async () => {
  const h = setup();
  await h.save({ share: true });
  const file = (await h.read())[0]!;
  const request = {
    ...scope,
    expectedOwnerId,
    expenseId,
    receiptId: file.receiptId,
    revision: file.revision,
    share: false,
  };
  await changeExpenseReceipt(h.client, actor, request);
  expect(await h.read()).toMatchObject([{ share: false, revision: 2 }]);
  await expect(changeExpenseReceipt(h.client, actor, request)).rejects.toThrow();
  await expect(
    changeExpenseReceipt(h.client, actor, {
      ...request,
      share: true,
      receiptId: "x".repeat(64),
      revision: 2,
    }),
  ).rejects.toThrow();
  await changeExpenseReceipt(h.client, actor, { ...request, share: true, revision: 2 });
  expect(await h.read()).toMatchObject([{ share: true, revision: 3 }]);
  expect([...h.paths].filter((path) => path.endsWith(".png"))).toHaveLength(1);
});
