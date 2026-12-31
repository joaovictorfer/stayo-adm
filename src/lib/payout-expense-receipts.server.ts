import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } from "pdf-lib";
import { receiptLimit, receiptMime } from "./payout-pix";
import { validateReceiptDocument } from "./pdf/payout-receipt-pdf";
import { selectionSchema } from "./payout-month-document";

type Client = SupabaseClient<Database>;
type Scope = { implementationId: string; month: string; expectedOwnerId?: string | undefined };
type Attachment = Scope & {
  expectedOwnerId: string;
  expenseId: string;
  file: File;
  share: boolean;
};
const bucket = "payout-receipts";
const unavailable = "Não foi possível conferir os recibos da despesa.";
const extensions = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" } as const;
const types = new Map(Object.entries(extensions).map(([mime, ext]) => [String(ext), mime]));

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}

// O `id` e o valor fornecidos pela tela não determinam o caminho ou a titularidade.
async function scope(client: Client, key: Scope) {
  const { implementationId, month } = selectionSchema.parse({
    implementationId: key.implementationId,
    month: key.month,
  });
  const role = await client.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
  if (role.error || role.data !== true) throw new Error("Acesso financeiro restrito.");
  const end = new Date(month + "-01T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const [project, expenses] = await Promise.all([
    client
      .from("implementation_projects")
      .select("id,owner_id,core_property_id")
      .eq("id", implementationId)
      .single(),
    client
      .from("property_expenses")
      .select(
        "id,implementation_id,occurred_on,amount_cents,charged_to_owner,created_at,category,description",
        { count: "exact" },
      )
      .eq("implementation_id", implementationId)
      .gte("occurred_on", month + "-01")
      .lte("occurred_on", end.toISOString().slice(0, 10)),
  ]);
  const p = project.data;
  if (
    project.error ||
    !p?.owner_id ||
    !p.core_property_id ||
    p.id !== implementationId ||
    (key.expectedOwnerId !== undefined && p.owner_id !== key.expectedOwnerId) ||
    expenses.error ||
    !expenses.data ||
    expenses.count !== expenses.data.length
  )
    throw new Error(unavailable);
  const folder = ["expense-receipts", p.id, p.core_property_id, p.owner_id, month].join("/");
  const items = await Promise.all(
    expenses.data.map(async (e) => {
      if (e.implementation_id !== p.id || !e.occurred_on.startsWith(month + "-") || !e.created_at)
        throw new Error(unavailable);
      const fingerprint = await digest(
        new TextEncoder().encode(
          JSON.stringify([
            folder,
            e.id,
            e.created_at,
            e.occurred_on,
            e.amount_cents,
            e.charged_to_owner,
            e.category,
            e.description,
          ]),
        ),
      );
      return {
        id: e.id,
        date: e.occurred_on,
        amount: e.amount_cents,
        charged: e.charged_to_owner,
        prefix: e.id + "_" + fingerprint,
      };
    }),
  );
  return { folder, items };
}

async function validate(bytes: Uint8Array, mime: string) {
  try {
    await validateReceiptDocument(bytes, mime);
    if (mime === "application/pdf") {
      const pdf = await PDFDocument.load(bytes);
      // Inspeciona também os dicionários diretos. Referências já estão na lista de objetos.
      const stack = pdf.context.enumerateIndirectObjects().map(([, obj]) => obj);
      const disallowed = new Set([
        "JS",
        "JavaScript",
        "EmbeddedFiles",
        "EF",
        "AA",
        "RichMediaContent",
        "XFA",
      ]);
      while (stack.length) {
        const obj = stack.pop();
        if (obj instanceof PDFStream) stack.push(obj.dict);
        if (obj instanceof PDFArray) stack.push(...obj.asArray());
        if (obj instanceof PDFDict) {
          if (obj.keys().some((key) => disallowed.has(key.decodeText()))) throw new Error();
          const action = obj.get(PDFName.of("S"));
          if (
            action instanceof PDFName &&
            ["Launch", "JavaScript", "SubmitForm", "ImportData"].includes(action.decodeText())
          )
            throw new Error();
          stack.push(...obj.values());
        }
      }
    }
  } catch {
    throw new Error("Use um PDF, JPG ou PNG legível, sem scripts, anexos ou senha.");
  }
}

export async function saveExpenseReceipt(client: Client, actor: string, data: Attachment) {
  const { folder, items } = await scope(client, data);
  const item = items.find((e) => e.id === data.expenseId);
  if (!data.expectedOwnerId || !item || (data.share && !item.charged))
    throw new Error("Confira a despesa e o responsável pelo pagamento.");
  if (!data.file.size || data.file.size > receiptLimit)
    throw new Error("Envie um recibo de até 10 MB.");
  const bytes = new Uint8Array(await data.file.arrayBuffer());
  const mime = receiptMime(bytes);
  await validate(bytes, mime);
  const path = folder + "/" + item.prefix + "_" + (await digest(bytes)) + "." + extensions[mime];
  // Um único objeto por conteúdo e lançamento, mesmo com envios concorrentes.
  // O marcador de autorização só é criado depois da validação e nunca por padrão.
  await add(actor, path, bytes, mime);
  if (data.share) await mark(actor, path, 1);
  return { ok: true };
}

async function add(actor: string, key: string, body: Uint8Array, contentType: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const files = supabaseAdmin.storage.from(bucket);

  const result = await files.upload(key, body, {
    contentType,
    cacheControl: "0",
    upsert: false,
    metadata: { actor },
  });
  const error = result.error;
  if (error?.status === 409 || error?.statusCode === "409" || error?.statusCode === "Duplicate")
    return;
  if (error || result.data?.path !== key)
    throw new Error("Gravação não confirmada. Atualize os recibos antes de tentar novamente.");
}

// Cada decisão é uma nova revisão imutável. A primeira inclui, a segunda
// retira do PDF e assim por diante. O arquivo original permanece privado.
function mark(actor: string, path: string, revision: number) {
  return add(
    actor,
    path + ".decision-" + String(revision).padStart(8, "0"),
    new TextEncoder().encode(
      JSON.stringify({ actor, at: new Date().toISOString(), revision, share: revision % 2 === 1 }),
    ),
    "application/json",
  );
}

async function catalogue(client: Client, key: Scope) {
  const { folder, items } = await scope(client, key);
  if (!items.length) return [];
  const files = client.storage.from(bucket);
  const active = new Map(items.map((item) => [item.prefix, item]));
  const found = new Map<string, string>();
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await files.list(folder, {
      limit: pageSize,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error || !data) throw new Error(unavailable);
    for (const entry of data) {
      if (!entry.created_at || !Number.isFinite(Date.parse(entry.created_at)))
        throw new Error(unavailable);
      found.set(entry.name, entry.created_at);
    }
    if (data.length < pageSize) break;
  }
  const revisions = new Map<string, number>();
  for (const name of found.keys()) {
    const decision = /^(.+)\.decision-(\d{8})$/.exec(name);
    if (decision)
      revisions.set(decision[1]!, Math.max(revisions.get(decision[1]!) ?? 0, Number(decision[2])));
  }
  const rows: {
    path: string;
    receiptId: string;
    revision: number;
    expenseId: string;
    date: string;
    amount: number;
    mime: string;
    share: boolean;
    createdAt: string;
  }[] = [];
  for (const [name, createdAt] of found) {
    const parts = /^([0-9a-f-]{36}_[0-9a-f]{64})_[0-9a-f]{64}\.(png|jpg|pdf)$/.exec(name);
    if (!parts) continue;
    const item = active.get(parts[1]!);
    const mime = types.get(parts[2]!);
    if (!item || !mime) continue;
    const revision = revisions.get(name) ?? 0;
    rows.push({
      path: folder + "/" + name,
      receiptId: await digest(new TextEncoder().encode(folder + "/" + name)),
      revision,
      expenseId: item.id,
      date: item.date,
      amount: item.amount,
      mime,
      share: item.charged && revision % 2 === 1,
      createdAt,
    });
  }
  return rows;
}

export async function changeExpenseReceipt(
  client: Client,
  actor: string,
  key: Scope & {
    expectedOwnerId: string;
    expenseId: string;
    receiptId: string;
    revision: number;
    share: boolean;
  },
) {
  const rows = await catalogue(client, key);
  const row = rows.find((r) => r.expenseId === key.expenseId && r.receiptId === key.receiptId);
  if (!row || row.revision !== key.revision || row.share === key.share || !key.expectedOwnerId)
    throw new Error("Atualize os recibos e confira o lançamento.");
  if (key.share) {
    const { items } = await scope(client, key);
    if (
      !items.some(
        (item) =>
          item.id === key.expenseId && item.charged && row.path.includes("/" + item.prefix + "_"),
      )
    )
      throw new Error("A despesa é de uso interno.");
  }
  await mark(actor, row.path, row.revision + 1);
  return { ok: true };
}

export async function readExpenseReceipts(client: Client, key: Scope) {
  const rows = await catalogue(client, key);
  const files = client.storage.from(bucket);
  const pageSize = 100;
  const signed = new Map<string, string>();
  for (let i = 0; i < rows.length; i += pageSize) {
    const batch = rows.slice(i, i + pageSize).map((row) => row.path);
    const { data, error } = await files.createSignedUrls(batch, 300);
    if (error || !data) throw new Error(unavailable);
    for (const url of data) {
      if (url.error || !url.path || !url.signedUrl || !batch.includes(url.path))
        throw new Error(unavailable);
      signed.set(url.path, url.signedUrl);
    }
  }
  return rows
    .map(({ path, ...row }) => {
      const url = signed.get(path);
      if (!url) throw new Error(unavailable);
      return { ...row, url };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}
