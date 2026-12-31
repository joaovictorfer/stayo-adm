import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";

type Client = SupabaseClient<Database>;
type Revision = { revision: number; payload: unknown };

const bucket = "payout-receipts";
const maxBytes = 2 * 1024 * 1024;
const maxRevision = 9_999_999_999;
const conflict = "O fechamento mudou. Atualize antes de salvar novamente.";
const unreadable = "Não foi possível conferir o histórico do fechamento.";
const invalid = "A versão arquivada está incompleta ou pertence a outro fechamento.";
const scope = z.object({
  implementationId: z
    .string()
    .uuid()
    .transform((id) => id.toLowerCase()),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});

// Comprovantes ficam em {imóvel}/{solicitação}/receipt. Este prefixo é reservado
// aos documentos internos do financeiro e não é aceito na baixa de pagamentos.
async function openArchive(client: Client, implementationId: string, month: string) {
  const parsed = scope.safeParse({ implementationId, month });
  if (!parsed.success) throw new Error("Imóvel ou mês inválido.");
  const role = await client.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
  if (role.error || role.data !== true) throw new Error("Acesso financeiro restrito.");

  const folder = `statements/${parsed.data.implementationId}/${month}`;
  const files = client.storage.from(bucket);
  const { data, error } = await files.list(folder, {
    limit: 1,
    sortBy: { column: "name", order: "desc" },
  });
  if (error || !Array.isArray(data)) throw new Error(unreadable);
  const match = /^(\d{10})\.json$/.exec(data[0]?.name ?? "");
  const latest = Number(match?.[1] ?? 0);
  if (data.length && !latest) throw new Error(unreadable);
  const path = (revision: number) => `${folder}/${String(revision).padStart(10, "0")}.json`;
  return { files, folder, latest, path };
}

export async function readRevision(
  client: Client,
  implementationId: string,
  month: string,
  version?: number,
): Promise<Revision | null> {
  if (
    version !== undefined &&
    (!Number.isSafeInteger(version) || version < 1 || version > maxRevision)
  )
    throw new Error("Versão inválida.");
  const { files, folder, latest, path } = await openArchive(client, implementationId, month);
  const revision = version ?? latest;
  if (!latest || revision > latest) return null;
  const { data, error } = await files.download(path(revision));
  if (error || !data) throw new Error(unreadable);
  if (!data.size || data.size > maxBytes) throw new Error(invalid);
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(await data.arrayBuffer());
    const doc = JSON.parse(json);
    if (
      doc.format === 1 &&
      doc.folder === folder &&
      doc.revision === revision &&
      Object.hasOwn(doc, "payload")
    )
      return { revision, payload: doc.payload };
  } catch {
    // Não retornar o conteúdo privado de um arquivo inválido em mensagens de erro.
  }
  throw new Error(invalid);
}

export async function appendRevision(
  client: Client,
  implementationId: string,
  month: string,
  expected: number,
  payload: unknown,
): Promise<number> {
  if (!Number.isSafeInteger(expected) || expected < 0 || expected >= maxRevision)
    throw new Error("Versão inválida.");
  const { folder, latest, path } = await openArchive(client, implementationId, month);
  if (latest !== expected) throw new Error(conflict);
  const revision = latest + 1;
  const json = JSON.stringify({ format: 1, folder, revision, payload }, (_, value) => {
    if (
      ["undefined", "function", "symbol", "bigint"].includes(typeof value) ||
      (typeof value === "number" && !Number.isFinite(value))
    )
      throw new Error("Dados inválidos para arquivar.");
    return value;
  });
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > maxBytes) throw new Error("O fechamento excede o limite de 2 MB.");

  // Dois operadores podem ter lido a mesma revisão. Só a criação atômica
  // deste nome pode vencer. Nunca sobrescrever nem retentar com outra versão.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const key = path(revision);
  const { data, error } = await supabaseAdmin.storage.from(bucket).upload(key, bytes, {
    contentType: "application/json",
    cacheControl: "0",
    upsert: false,
  });
  if (error?.status === 409 || error?.statusCode === "409" || error?.statusCode === "Duplicate")
    throw new Error(conflict);
  if (error || data?.path !== key)
    throw new Error("Gravação não confirmada. Atualize o histórico antes de tentar novamente.");
  return revision;
}
