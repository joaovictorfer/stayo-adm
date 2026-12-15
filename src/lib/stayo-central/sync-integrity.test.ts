import { describe, expect, it, vi } from "vitest";
import { listAll } from "./sync.server";
import { createCentralHttp } from "./http.server";
import { syncReservationSchema } from "./contracts";

const uuid = (n: number) => "00000000-0000-4000-8000-" + n.toString().padStart(12, "0");
const meta = { request_id: "fixture", api_version: "v1" };
const row = {
  id: uuid(3),
  property_id: uuid(1),
  status: "confirmed",
  is_block: false,
  cancelled_at: null,
  updated_at: "2026-12-11T00:00:00.999002+00:00",
  channel: "direta",
  checkin_date: "2026-12-15",
  checkout_date: "2026-12-16",
  reservation_code: null,
  external_reservation_id: null,
  guest_name: null,
};
const next = { ...row, id: uuid(4), updated_at: "2026-12-11T00:00:00.999001Z" };
const query = { property_id: row.property_id, limit: "1" };
const cursor = Buffer.from(row.updated_at + "|" + row.id).toString("base64url");
const page = (items: unknown[], more = false, override = {}) => ({
  ok: true,
  data: {
    meta,
    data: {
      items,
      page: {
        limit: 1,
        count: items.length,
        has_more: more,
        next_cursor: more ? cursor : null,
        ...override,
      },
    },
  },
});

describe("Integridade de reservas · contrato da API Central", () => {
  it("aceita páginas ordenadas até os microssegundos e transmite o cursor completo", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(page([row], true))
      .mockResolvedValueOnce(page([next]));
    expect(await listAll({ get }, "reservations", query)).toEqual([row, next]);
    expect(get.mock.calls[1]?.[2]).toEqual({ ...query, cursor });
  });
  it.each([
    ["conteúdo HTTP parcial", { ...page([row]), status: 206 }],
    ["count divergente", page([row], false, { count: 0 })],
    ["limit divergente", page([row], false, { limit: 2 })],
    ["itens acima do limite", page([row, next])],
    ["página vazia contraditória", page([], true)],
    ["cursor nulo", page([row], true, { next_cursor: null })],
    ["cursor ausente", page([row], true, { next_cursor: undefined })],
    ["cursor inválido", page([row], true, { next_cursor: "   " })],
    ["cursor de outra linha", page([next], true)],
    ["cursor após a última página", page([row], false, { next_cursor: cursor })],
    ["imóvel divergente", page([{ ...row, property_id: uuid(2) }])],
    ["chave ausente", page([{ ...row, id: undefined }])],
    ["chave inválida", page([{ ...row, id: "x" }])],
    ["sem data de saída", page([{ ...row, checkout_date: null }])],
    ["datas invertidas", page([{ ...row, checkout_date: "2026-12-14" }])],
    ["sem situação", page([{ ...row, status: undefined }])],
    ["situação desconhecida", page([{ ...row, status: "incerto" }])],
    ["sem indicação de bloqueio", page([{ ...row, is_block: undefined }])],
    ["cancelamento contraditório", page([{ ...row, cancelled_at: row.updated_at }])],
    ["envelope parcial", { ok: true, data: { data: page([row]).data.data } }],
  ])("recusa %s antes de devolver qualquer candidato", async (_reason, result) => {
    await expect(listAll({ get: async () => result }, "reservations", query)).rejects.toThrow();
  });
  it.each([
    ["página final vazia", page([])],
    ["cursor repetido", page([next], true, { next_cursor: cursor })],
    ["id repetido em outra página", page([{ ...next, id: row.id }])],
    ["ordem fora do cursor", page([{ ...next, updated_at: row.updated_at }])],
    ["timeout", { ok: false, kind: "timeout" }],
    ["integração indisponível", { ok: false, kind: "unavailable" }],
  ])("descarta a lista inteira ao encontrar %s após a primeira página", async (_reason, result) => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(page([row], true))
      .mockResolvedValueOnce(result);
    await expect(listAll({ get }, "reservations", query)).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["detalhe", "/admin/reservations/", "fixture", "not_found", true],
    ["recebível", "/finance/receivables/", "fixture", "not_found", false],
    ["requisição divergente", "/admin/reservations/", "different", "not_found", false],
    ["erro inconclusivo", "/admin/reservations/", "fixture", "unknown", false],
  ] as const)(
    "404 de %s exige origem comprovada",
    async (_name, prefix, requestId, code, valid) => {
      const client = createCentralHttp({
        token: "fixture",
        fetcher: async () =>
          Response.json(
            { error: { code }, meta },
            { status: 404, headers: { "X-Api-Version": "v1", "X-Request-Id": requestId } },
          ),
      });
      const result = await client.get(prefix + row.id, syncReservationSchema);
      expect(!result.ok && !!result.confirmedMissing).toBe(valid);
    },
  );
});
