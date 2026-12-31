import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { appendRevision, readRevision } from "./payout-archive.server";

const { upload } = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    storage: {
      from: (bucket: string) => {
        if (bucket !== "payout-receipts") throw new Error("Destino incorreto");
        return { upload };
      },
    },
  },
}));

const id = "aaaaaaaa-1111-4111-8111-111111111111";
const month = "2026-12";
const folder = `statements/${id}/${month}`;
const first = `${folder}/0000000001.json`;
const objects = new Map<string, Blob>();
const closed = { status: "closed", amountCents: 0 };

beforeEach(() => {
  objects.clear();
  upload.mockReset().mockImplementation(async (path: string, bytes: Uint8Array<ArrayBuffer>) => {
    if (objects.has(path)) return { data: null, error: { status: 409 } };
    objects.set(path, new Blob([bytes]));
    return { data: { path }, error: null };
  });
});

function session() {
  const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
  const list = vi.fn().mockImplementation(async (prefix: string) => {
    const names = [...objects.keys()]
      .filter((key) => key.startsWith(prefix + "/"))
      .map((key) => key.slice(prefix.length + 1))
      .sort()
      .reverse();
    return { data: names.slice(0, 1).map((name) => ({ name })), error: null };
  });
  const download = vi.fn().mockImplementation(async (key: string) => ({
    data: objects.get(key) ?? null,
    error: objects.has(key) ? null : { status: 404 },
  }));
  const from = vi.fn().mockReturnValue({ list, download });
  const client = { rpc, storage: { from } } as unknown as SupabaseClient<Database>;
  return { client, rpc, from, list, download };
}

describe("arquivo privado dos fechamentos", () => {
  it("lista pela sessão do financeiro, preserva versões e isola competência e imóvel", async () => {
    const { client, rpc, list, from, download } = session();
    expect(await readRevision(client, id, month)).toBeNull();
    expect(await appendRevision(client, id.toUpperCase(), month, 0, closed)).toBe(1);
    expect(upload).toHaveBeenCalledWith(first, expect.any(Uint8Array), {
      contentType: "application/json",
      cacheControl: "0",
      upsert: false,
    });
    for (let i = 1; i < 10; i++) await appendRevision(client, id, month, i, { draft: i });
    expect(await readRevision(client, id, month)).toEqual({ revision: 10, payload: { draft: 9 } });
    expect(download).toHaveBeenLastCalledWith(`${folder}/0000000010.json`);
    expect(await readRevision(client, id, month, 1)).toEqual({ revision: 1, payload: closed });
    expect(await readRevision(client, id, month, 11)).toBeNull();
    expect(list).toHaveBeenLastCalledWith(folder, {
      limit: 1,
      sortBy: { column: "name", order: "desc" },
    });
    expect(await readRevision(client, id, "2027-01")).toBeNull();
    expect(await readRevision(client, id.replace("a", "b"), month)).toBeNull();
    expect(from).toHaveBeenCalledWith("payout-receipts");
    expect(rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "finance"],
    });
  });

  it.each([{ data: false }, { data: null }, { data: true, error: { status: 403 } }])(
    "nega leitura e gravação sem confirmação do papel financeiro",
    async (result) => {
      const { client, rpc, from } = session();
      rpc.mockResolvedValue(result);
      await expect(readRevision(client, id, month)).rejects.toThrow("restrito");
      await expect(appendRevision(client, id, month, 0, closed)).rejects.toThrow("restrito");
      expect(from).not.toHaveBeenCalled();
      expect(upload).not.toHaveBeenCalled();
    },
  );

  it("não converte falha de leitura em arquivo vazio", async () => {
    const { client, list, download } = session();
    list.mockResolvedValueOnce({ data: [], error: { status: 403 } });
    await expect(appendRevision(client, id, month, 0, closed)).rejects.toThrow("histórico");
    expect(upload).not.toHaveBeenCalled();
    await appendRevision(client, id, month, 0, closed);
    download.mockResolvedValueOnce({ data: null, error: { status: 403 } });
    await expect(readRevision(client, id, month)).rejects.toThrow("histórico");
  });

  it("resolve a corrida de dois fechamentos sem sobrescrever o vencedor ou saltar uma versão", async () => {
    const { client } = session();
    const other = session();
    // O segundo operador já tinha lido a lista vazia quando o primeiro gravou.
    other.list.mockResolvedValueOnce({ data: [], error: null });
    expect(await appendRevision(client, id, month, 0, closed)).toBe(1);
    await expect(appendRevision(other.client, id, month, 0, { amountCents: 42 })).rejects.toThrow(
      "mudou",
    );
    expect(await readRevision(other.client, id, month)).toEqual({ revision: 1, payload: closed });
    expect(upload).toHaveBeenCalledTimes(2);
    await expect(appendRevision(client, id, month, 0, closed)).rejects.toThrow("mudou");
    await expect(appendRevision(client, id, month, 2, closed)).rejects.toThrow("mudou");
    expect(upload).toHaveBeenCalledTimes(2);
    expect([...objects.keys()]).toEqual([first]);
  });

  it("trata confirmação de envio divergente como resultado incerto", async () => {
    const { client } = session();
    upload.mockResolvedValueOnce({ data: { path: "outro" }, error: null });
    await expect(appendRevision(client, id, month, 0, closed)).rejects.toThrow("não confirmada");
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("rejeita caminhos, versões, valores e tamanhos inválidos", async () => {
    const { client } = session();
    await expect(readRevision(client, id + "/../", month)).rejects.toThrow("inválido");
    await expect(appendRevision(client, id, "2026-13", 0, closed)).rejects.toThrow("inválido");
    await expect(readRevision(client, id, month, 0)).rejects.toThrow("Versão");
    for (const version of [NaN, -1, 1.1, 9_999_999_999])
      await expect(appendRevision(client, id, month, version, closed)).rejects.toThrow("Versão");
    await expect(appendRevision(client, id, month, 0, { total: NaN })).rejects.toThrow("inválidos");
    await expect(appendRevision(client, id, month, 0, "á".repeat(1024 * 1024))).rejects.toThrow(
      "limite",
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it("recusa arquivo malformado, fora de escopo, grande demais ou com versão inconsistente", async () => {
    const { client } = session();
    const doc = { format: 1, folder, revision: 1, payload: closed };
    for (const content of [
      "{",
      "x".repeat(2 * 1024 * 1024 + 1),
      JSON.stringify({ ...doc, folder: folder.replace(month, "2026-11") }),
      JSON.stringify({ ...doc, revision: 2 }),
    ]) {
      objects.set(first, new Blob([content]));
      await expect(readRevision(client, id, month)).rejects.toThrow("arquivada");
    }
    objects.set(`${folder}/inválido`, new Blob(["{}"]));
    await expect(readRevision(client, id, month)).rejects.toThrow("histórico");
  });
});
