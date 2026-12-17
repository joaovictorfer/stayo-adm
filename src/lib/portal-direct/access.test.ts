import { beforeEach, expect, it, vi } from "vitest";
import { serveDirect } from "./access.server";

const links = vi.hoisted(() => ({
  audit: vi.fn(),
  permit: vi.fn(),
  resolve: vi.fn(),
  resume: vi.fn(),
  seal: vi.fn(),
  stillCurrent: vi.fn(),
}));
const data = vi.hoisted(() => ({ directPortfolio: vi.fn(), directReport: vi.fn() }));
vi.mock("./link.server", () => links);
vi.mock("./portfolio.server", () => data);
const guide = vi.hoisted(() => ({ readDirectGuide: vi.fn() }));
vi.mock("./guide.server", () => guide);
const db = {} as Parameters<typeof serveDirect>[1];
const origin = "https://adm.stayogramado.com.br";
const code = "KPTDJE6EPAYRQ8SA";
const ref = "a".repeat(64);
const input = { action: "open", secret: "c".repeat(64), code };
const download = { action: "download", cpf: "52998224725", ref, code };
const link = { until: Date.now() + 1200000, generation: "generation", ownerId: "owner" };
function request(
  body: unknown,
  opts: { headers?: Record<string, string>; query?: string; cookie?: boolean } = {},
) {
  return serveDirect(
    new Request(origin + "/api/public/portal-direct" + (opts.query ?? ""), {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-stayo-portal": "1",
        ...(opts.cookie ? { cookie: "__Host-stayo-direct-" + code + "=session" } : {}),
        ...opts.headers,
      },
      body: JSON.stringify(body),
    }),
    db,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  links.resolve.mockResolvedValue(link);
  links.seal.mockResolvedValue("session");
  links.resume.mockResolvedValue(link);
  links.stillCurrent.mockResolvedValue(true);
  links.permit.mockResolvedValue(true);
  links.audit.mockResolvedValue(undefined);
  data.directPortfolio.mockResolvedValue({
    properties: [{ ref, label: "Ficha", notes: "privado" }],
    reports: [{ ref, propertyRef: ref, label: "Ficha", competence: "2026-12", total: 1234 }],
    reviewing: false,
    document: "privado",
  });
  data.directReport.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
});
it("abre com segredo, emite cookie privado e não envia valores ou campos internos", async () => {
  const res = await request(input);
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toMatch(
    /__Host-stayo-direct-.*=session; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=\d+/,
  );
  expect(res.headers.get("cache-control")).toContain("no-store");
  const output = await res.text();
  for (const prohibited of [
    "privado",
    "document",
    "notes",
    "total",
    input.secret,
    link.generation,
    "session",
  ])
    expect(output).not.toContain(prohibited);
  expect(links.resolve).toHaveBeenCalledWith(db, code, input.secret);
  expect(links.permit).toHaveBeenCalledWith(db, link, "opened");
});
it("não promove código público a credencial, nem mistura com outro cookie", async () => {
  expect((await request({ action: "resume", code })).status).toBe(401);
  expect((await request(download)).status).toBe(401);
  links.resolve.mockResolvedValue(null);
  expect((await request(input, { cookie: true })).status).toBe(401);
  expect(links.resume).not.toHaveBeenCalled();
  expect(data.directPortfolio).not.toHaveBeenCalled();
  expect(data.directReport).not.toHaveBeenCalled();
});
it.each([
  { origin: "https://example.invalid" },
  { "sec-fetch-site": "cross-site" },
  { "content-type": "text/plain" },
  { "x-stayo-portal": "0" },
])("nega origem ou formato indevido %s", async (headers) => {
  expect((await request(input, { headers })).status).toBe(403);
  expect(links.resolve).not.toHaveBeenCalled();
});
it("nega parâmetros externos e corpos grandes antes da consulta", async () => {
  expect((await request(input, { query: "?teste=1" })).status).toBe(403);
  for (const item of [
    { ...input, ownerId: "outro" },
    { ...download, cpf: "invalido" },
    { ...input, secret: "c".repeat(2500) },
    { code, action: "open" },
  ])
    expect((await request(item)).status).toBe(400);
  expect(links.resolve).not.toHaveBeenCalled();
});
it("retoma sem renovar o tempo de vida, sai e apaga a sessão", async () => {
  const resumed = await request({ action: "resume", code }, { cookie: true });
  expect(resumed.status).toBe(200);
  expect(resumed.headers.has("set-cookie")).toBe(false);
  const closed = await request({ action: "exit", code }, { cookie: true });
  expect(closed.status).toBe(204);
  expect(closed.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(links.audit).toHaveBeenCalledWith(db, link, "closed");
});
it("condiciona o PDF à sessão, limite, CPF, escopo e nova conferência de revogação", async () => {
  links.permit.mockResolvedValueOnce(false);
  expect((await request(download, { cookie: true })).status).toBe(429);
  expect(data.directReport).not.toHaveBeenCalled();
  data.directReport.mockResolvedValueOnce(null);
  const denied = await request(download, { cookie: true });
  expect(denied.status).toBe(403);
  expect(await denied.text()).toBe("");
  links.stillCurrent.mockResolvedValueOnce(false);
  expect((await request(download, { cookie: true })).status).toBe(401);
  expect(links.audit).not.toHaveBeenCalled();
  const ok = await request(download, { cookie: true });
  expect(ok.status).toBe(200);
  expect(ok.headers.get("content-type")).toBe("application/pdf");
  expect(ok.headers.get("content-disposition")).toMatch(/^attachment/);
  expect(links.audit).toHaveBeenCalledWith(db, link, "download");
  expect(links.permit).toHaveBeenCalledWith(db, link, "download_attempt");
  expect(data.directReport).toHaveBeenCalledWith(
    db,
    link.ownerId,
    link.generation,
    ref,
    download.cpf,
  );
});
it("interrompe uma leitura revogada em andamento e não vaza erro da auditoria", async () => {
  links.stillCurrent.mockResolvedValueOnce(false);
  expect((await request(input)).status).toBe(401);
  links.permit.mockRejectedValueOnce(Error("detalhe interno"));
  const no = await request(download, { cookie: true });
  expect(no.status).toBe(503);
  expect(await no.text()).toBe("");
  expect(data.directReport).not.toHaveBeenCalled();
});
const query = { action: "calendar", code, from: "2026-12-01", until: "2027-01-01" };
const calendarItem = {
  ref,
  guideStatus: "ready",
  nights: {
    "2026-12-28": {
      state: "occupied",
      quality: "partial",
      arrival: null,
      departure: null,
      origin: "Direta",
      checkIn: "2026-12-28",
      checkOut: "2027-01-03",
    },
  },
};
it("só lê o período na sessão válida, sem CPF, resposta privada e limite separado", async () => {
  guide.readDirectGuide.mockResolvedValue([calendarItem]);
  expect((await request(query)).status).toBe(401);
  expect(guide.readDirectGuide).not.toHaveBeenCalled();
  const res = await request(query, { cookie: true });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.has("set-cookie")).toBe(false);
  expect(await res.json()).toEqual({
    from: query.from,
    until: query.until,
    properties: [calendarItem],
  });
  expect(guide.readDirectGuide).toHaveBeenCalledWith(db, link, query.from, query.until);
  expect(links.permit).toHaveBeenCalledWith(db, link, "calendar");
  expect(data.directReport).not.toHaveBeenCalled();
  links.permit.mockResolvedValue(false);
  expect((await request(query, { cookie: true })).status).toBe(429);
  expect(guide.readDirectGuide).toHaveBeenCalledTimes(1);
});
it("revalida a revogação antes de entregar as noites", async () => {
  guide.readDirectGuide.mockResolvedValue([calendarItem]);
  links.stillCurrent.mockResolvedValue(false);
  const res = await request(query, { cookie: true });
  expect(res.status).toBe(401);
  expect(await res.text()).toBe("");
});
it.each([
  { ownerId: "x" },
  { property_id: "x" },
  { ref },
  { cpf: download.cpf },
  { secret: input.secret },
  { until: query.from },
  { from: "2026-09-29" },
  { until: "2027-02-29" },
  { until: "2027-05-01" },
])("recusa seleção ou período inválido %#", async (extra) => {
  expect((await request({ ...query, ...extra }, { cookie: true })).status).toBe(400);
  expect(guide.readDirectGuide).not.toHaveBeenCalled();
});
it("rejeita dados privados, datas fora do período, origem livre e disponibilidade sem prova", async () => {
  for (const extra of [
    { guest_name: "privado" },
    { state: "free" },
    { origin: "privado" },
    { checkOut: "2026-12-27" },
  ]) {
    guide.readDirectGuide.mockResolvedValue([
      {
        ...calendarItem,
        nights: { "2026-12-28": { ...calendarItem.nights["2026-12-28"], ...extra } },
      },
    ]);
    const res = await request(query, { cookie: true });
    expect(res.status).toBe(503);
    expect(await res.text()).toBe("");
  }
  guide.readDirectGuide.mockResolvedValue([calendarItem]);
  expect((await request({ ...query, until: "2026-12-20" }, { cookie: true })).status).toBe(503);
});
