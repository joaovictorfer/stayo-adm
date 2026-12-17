import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CENTRAL_BASE_URL } from "../stayo-central/contracts";
import { meta, oid, pid, reservationFixture } from "../stayo-central/fixtures.test-support";
import { readAdminGuide, readDirectGuide } from "./guide.server";
import { calendarScope } from "./portfolio.server";

vi.mock("./portfolio.server", () => ({ calendarScope: vi.fn() }));
const scope = vi.mocked(calendarScope);
const db = {} as Parameters<typeof calendarScope>[0];
const link = { ownerId: crypto.randomUUID(), generation: crypto.randomUUID() };
const ref = "a".repeat(64);
const target = { ref, propertyId: pid, subject: oid, revision: "b".repeat(64) };
const other = crypto.randomUUID();
const from = "2027-01-01";
const until = "2027-02-01";
const read = () => readDirectGuide(db, link, from, until);
const review = { ref, guideStatus: "review", nights: {} };
const unavailable = { ref, guideStatus: "unavailable", nights: {} };

const stay = {
  ...reservationFixture(),
  channel: "Booking",
  source_channel: "Booking.com",
  checkin_date: "2026-12-29",
  checkout_date: "2027-01-02",
  guest_name: "Identidade confidencial",
  document: "documento privado",
};
const nights = {
  [from]: {
    state: "occupied",
    quality: "partial",
    arrival: null,
    departure: null,
    origin: "Booking.com",
    checkIn: stay.checkin_date,
    checkOut: stay.checkout_date,
  },
};

const ownerPath = "/api/v1/admin/owners/" + oid;
const propertyPath = "/api/v1/admin/properties/" + pid;
const reservationsPath = "/api/v1/admin/reservations";
const wire = vi.fn<typeof fetch>();
const urls = () => wire.mock.calls.map(([url]) => new URL(String(url)));
const pages = () => urls().filter((url) => url.pathname === reservationsPath);
const ok = (data: unknown) => Response.json({ data, meta });
const failure = (status: number) =>
  new Response("erro privado do provedor", { status, headers: { "Retry-After": "60" } });
function page(items: unknown[], next: string | null = null) {
  return ok({
    items,
    page: { limit: 100, count: items.length, has_more: next !== null, next_cursor: next },
  });
}

// Apenas o transporte do Guia e o escopo local são simulados. Os GETs,
// contratos, paginação, projeção e a segunda autorização são os de produção.
function guide() {
  const membership = {
    property_id: pid,
    role: "proprietario",
    status: "ativo",
    start_date: "2026-12-01",
    end_date: null as string | null,
  };
  const owner = {
    id: oid,
    is_active: true,
    full_name: "Nome privado",
    properties: [membership],
  };
  const property = {
    id: pid,
    code: "IMV-01000",
    property_code: "AB-B101",
    status: "ativo",
    owners: [{ owner_id: oid, role: "proprietario", status: "active", owner_name: "Nome privado" }],
  };
  const source = {
    owner: () => ok(owner),
    property: () => ok(property),
    reservations: (_query: URLSearchParams) => page([stay]),
  };
  wire.mockImplementation(async (input) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case ownerPath:
        return source.owner();
      case propertyPath:
        return source.property();
      case reservationsPath:
        return source.reservations(url.searchParams);
      default:
        return failure(404);
    }
  });
  return { membership, owner, property, source };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T12:00:00-03:00"));
  vi.stubEnv("STAYO_API_TOKEN", "credencial-simulada");
  vi.stubEnv("STAYO_API_URL", CENTRAL_BASE_URL);
  vi.stubGlobal("fetch", wire);
  scope.mockResolvedValue({ refs: [ref], targets: [target] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("consulta só o imóvel e o titular autorizados, revalida e não repassa o envelope administrativo", async () => {
  guide();
  expect(await read()).toStrictEqual([{ ref, guideStatus: "ready", nights }]);
  expect(scope).toHaveBeenCalledTimes(2);
  expect(scope).toHaveBeenLastCalledWith(db, link.ownerId, link.generation);
  expect(urls().map((u) => u.pathname)).toEqual([
    ownerPath,
    propertyPath,
    reservationsPath,
    ownerPath,
    propertyPath,
  ]);
  for (const [url, options] of wire.mock.calls) {
    expect(String(url)).toMatch(/^https:\/\/guia\.stayogramado\.com\.br\/api\/v1\/admin\//);
    expect(options).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      headers: { Authorization: "Bearer credencial-simulada" },
    });
  }
  // Limitar por checkin_from omitiria uma reserva iniciada em dezembro.
  expect(Object.fromEntries(pages()[0]!.searchParams)).toEqual({
    property_id: pid,
    owner_id: oid,
    include_blocks: "true",
    limit: "100",
  });
});

it("não toca na API sem titular e não aceita carteira com dois sujeitos", async () => {
  guide();
  scope.mockResolvedValueOnce({ refs: [ref], targets: [] });
  expect(await read()).toEqual([review]);
  scope.mockResolvedValueOnce({
    refs: [ref, "outro"],
    targets: [target, { ...target, ref: "outro", subject: other }],
  });
  await expect(read()).rejects.toThrow();
  expect(wire).not.toHaveBeenCalled();
});

it.each([
  { role: "representante" },
  { status: "inativo" },
  { start_date: "2027-01-02" },
  { end_date: "2026-12-31" },
  { property_id: other },
])("retém o imóvel antes de consultar reservas com vínculo incompatível %j", async (override) => {
  const { membership } = guide();
  Object.assign(membership, override);
  expect(await read()).toEqual([review]);
  expect(pages()).toHaveLength(0);
});

it.each(["titular inativo", "vínculo repetido", "papel divergente", "outro dono"])(
  "exige concordância dos dois lados, inclusive com %s",
  async (reason) => {
    const { owner, property, membership } = guide();
    if (reason === "titular inativo") owner.is_active = false;
    if (reason === "vínculo repetido") owner.properties.push({ ...membership });
    if (reason === "papel divergente") property.owners[0]!.role = "coproprietario";
    if (reason === "outro dono") property.owners[0]!.owner_id = other;
    expect(await read()).toEqual([review]);
    expect(pages()).toHaveLength(0);
  },
);

it.each(["vigência", "papel", "código", "atividade"])(
  "descarta noites se mudar %s durante o GET de reservas",
  async (field) => {
    const { membership, property, source, owner } = guide();
    source.reservations = () => {
      if (field === "vigência") membership.start_date = "2026-12-02";
      if (field === "papel") property.owners[0]!.role = "representante";
      if (field === "código") property.property_code = "AB-B102";
      if (field === "atividade") owner.is_active = false;
      return page([stay]);
    };
    expect(await read()).toEqual([review]);
    expect(pages()).toHaveLength(1);
  },
);

it("descarta a carteira completa se a revisão local mudar durante o GET", async () => {
  guide();
  scope.mockResolvedValueOnce({ refs: [ref], targets: [target] }).mockResolvedValueOnce({
    refs: [ref],
    targets: [{ ...target, revision: "outra" }],
  });
  await expect(read()).rejects.toThrow();
  expect(pages()).toHaveLength(1);
});

it("distingue ausência de reservas de falha da API e preserva a ordem das demais fichas", async () => {
  const { source } = guide();
  source.reservations = () => page([]);
  scope.mockResolvedValue({
    refs: ["sem-titular", "outro", ref],
    targets: [target, { ...target, ref: "outro", propertyId: other }],
  });
  expect(await read()).toEqual([
    { ...review, ref: "sem-titular" },
    { ...unavailable, ref: "outro" },
    { ref, guideStatus: "ready", nights: {} },
  ]);
  expect(pages()).toHaveLength(1);
});

it.each([401, 503])(
  "não libera dados se o Guia responder %i na segunda autorização",
  async (status) => {
    const { source, owner } = guide();
    let calls = 0;
    source.owner = () => (++calls === 1 ? ok(owner) : failure(status));
    await expect(read()).rejects.toThrow("Falha na leitura do Guia");
    expect(pages()).toHaveLength(1);
  },
);

it.each(["credencial", "origem"])("falha antes do transporte com %s inválida", async (field) => {
  guide();
  if (field === "credencial") vi.stubEnv("STAYO_API_TOKEN", "");
  else vi.stubEnv("STAYO_API_URL", "https://outra.invalid/api/v1");
  await expect(read()).rejects.toThrow();
  expect(wire).not.toHaveBeenCalled();
});

it("lê todas as páginas com o mesmo escopo e inclui o bloqueio da segunda página", async () => {
  const { source } = guide();
  source.reservations = (params) =>
    params.has("cursor")
      ? page([
          {
            ...stay,
            id: other,
            checkin_date: stay.checkout_date,
            checkout_date: "2027-01-03",
            is_block: true,
            block_reason: "nota privada",
          },
        ])
      : page([stay], "pagina-2");
  expect(await read()).toStrictEqual([
    {
      ref,
      guideStatus: "ready",
      nights: {
        ...nights,
        [stay.checkout_date]: {
          state: "blocked",
          quality: "partial",
          arrival: null,
          departure: null,
        },
      },
    },
  ]);
  const [one, two] = pages();
  expect(Object.fromEntries(two!.searchParams)).toEqual({
    ...Object.fromEntries(one!.searchParams),
    cursor: "pagina-2",
  });
});

it.each(["cursor repetido", "id repetido", "outro imóvel", "erro HTTP", "contagem divergente"])(
  "rejeita a primeira página quando a próxima tem %s",
  async (fault) => {
    const { source } = guide();
    source.reservations = (params) => {
      if (!params.has("cursor")) return page([stay], "pagina-2");
      if (fault === "cursor repetido") return page([{ ...stay, id: other }], "pagina-2");
      if (fault === "outro imóvel") return page([{ ...stay, id: other, property_id: other }]);
      if (fault === "erro HTTP") return failure(401);
      if (fault === "contagem divergente")
        return ok({
          items: [{ ...stay, id: other }],
          page: { count: 2, limit: 100, has_more: false, next_cursor: null },
        });
      return page([stay]);
    };
    expect(await read()).toEqual([unavailable]);
    expect(pages()).toHaveLength(2);
  },
);

it("restringe a consulta administrativa ao código oficial e às noites sem dados do titular", async () => {
  guide();
  expect(await readAdminGuide(pid, from, until)).toStrictEqual({ code: "AB-B101", nights });
  expect(scope).not.toHaveBeenCalled();
  expect(urls().map((u) => u.pathname)).toEqual([propertyPath, reservationsPath]);
  expect(Object.fromEntries(pages()[0]!.searchParams)).toEqual({
    property_id: pid,
    include_blocks: "true",
    limit: "100",
  });
});

it("não aceita resposta de outro imóvel na consulta interna ou no portal", async () => {
  const { property } = guide();
  property.id = other;
  await expect(readAdminGuide(pid, from, until)).rejects.toThrow();
  expect(await read()).toEqual([unavailable]);
  expect(pages()).toHaveLength(0);
});
