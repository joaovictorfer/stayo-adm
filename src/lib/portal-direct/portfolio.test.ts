import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import type { Database } from "../../integrations/supabase/types";
import { calendarScope, directPortfolio, directReport } from "./portfolio.server";

const owner = crypto.randomUUID();
const subject = crypto.randomUUID();
const generation = crypto.randomUUID();
const cpf = "52998224725";
const day = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
const month = {
  competence: "2026-10",
  total: 45000,
  ownerTotal: 30000,
  airbnbReceived: 0,
  expenses: 500,
  transferred: 10000,
  closingAmount: 29500,
  balance: 19500,
};
function setup() {
  const titular = {
    id: owner,
    core_owner_id: subject,
    lifecycle_status: "ativo",
    updated_at: day(8),
    document: "529.982.247-25" as string | null,
  };
  const project = {
    id: crypto.randomUUID(),
    owner_id: owner,
    code: "IMP-12345",
    status: "ativo",
    operational_status: "operacao",
    core_owner_id: subject,
    core_property_id: crypto.randomUUID(),
    unit: "A102",
    updated_at: day(7),
  };
  const participant = {
    id: crypto.randomUUID(),
    implementation_id: project.id,
    owner_id: owner,
    role: "proprietario",
  };
  const publication = {
    id: crypto.randomUUID(),
    implementation_id: project.id,
    owner_id: owner,
    created_at: day(3),
    expires_at: day(-14),
    revoked_at: null as string | null,
    snapshot: {
      implementationId: project.id,
      code: project.code,
      situation: "operacao",
      publishedAt: day(4),
      months: [{ ...month }],
    },
  };
  const tables: Record<string, object[]> = {
    owner_records: [titular],
    implementation_projects: [project],
    implementation_owners: [participant],
    owner_workspace_links: [publication],
  };
  const trace: string[] = [];
  const hooks = { partial: false, onLinks: () => {} };
  // Emula o transporte PostgREST do cliente real. Nenhuma requisição sai do teste.
  const db = createClient<Database>("https://isolamento.invalid", "teste-local", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input.toString());
        if (init?.method !== "GET") throw Error("Consulta inesperada");
        const table = url.pathname.split("/").at(-1)!;
        const select = url.searchParams.get("select")!;
        trace.push(decodeURIComponent(url.href));
        if (table === "owner_workspace_links") hooks.onLinks();
        const rows = tables[table]!.filter((item) => {
          for (const [k, v] of url.searchParams) {
            const val = (item as Record<string, unknown>)[k];
            if (v.startsWith("eq.") && val !== v.slice(3)) return false;
            if (v.startsWith("in.(") && !v.includes(String(val))) return false;
            if (v === "is.null" && val !== null) return false;
            if (v.startsWith("gt.") && !(String(val) > v.slice(3))) return false;
          }
          return true;
        }).map((item) =>
          Object.fromEntries(
            select.split(",").map((field) => {
              const [alias, path = alias] = field.split(":");
              const value = path!
                .split("->")
                .reduce<unknown>((acc, k) => (acc as Record<string, unknown>)?.[k], item);
              return [alias, value ?? null];
            }),
          ),
        );
        const count = rows.length + (hooks.partial && table === "implementation_owners" ? 1 : 0);
        return Response.json(rows, { headers: { "Content-Range": "0-0/" + count } });
      },
    },
  });
  return { db, publication, titular, participant, project, trace, tables, hooks };
}

it("retorna só referências opacas, competências e rótulos permitidos, sem consultar hóspedes", async () => {
  const { db, project, tables, trace } = setup();
  tables["implementation_projects"]!.push({
    ...project,
    id: crypto.randomUUID(),
    code: "IMP-12346",
    unit: "Dado privado",
    core_property_id: null,
    status: "prospect",
    operational_status: "implantacao",
  });
  const view = await directPortfolio(db, owner, generation);
  expect(view.properties.map((p) => p.label)).toEqual(["IMP-12345 · Unidade A102", "IMP-12346"]);
  expect(view.reviewing).toBe(false);
  expect(view.reports).toEqual([
    {
      ref: expect.stringMatching(/^[a-f0-9]{64}$/),
      propertyRef: view.properties[0]!.ref,
      label: view.properties[0]!.label,
      competence: month.competence,
    },
  ]);
  expect(trace.join(" ")).not.toMatch(
    /document|token_hash|reservations|history|name|address|phone|email|[=,]snapshot[,&#]/,
  );
  expect(JSON.stringify(view)).not.toMatch(
    /Dado privado|balance|total|CPF|[0-9a-f]{8}-[0-9a-f]{4}-/,
  );
});

it("só libera para o CPF válido do titular e a geração e versão que publicaram o relatório", async () => {
  const { db, trace, titular, publication } = setup();
  const { ref } = (await directPortfolio(db, owner, generation)).reports[0]!;
  const result = await directReport(db, owner, generation, ref, cpf);
  expect(new TextDecoder().decode(result?.slice(0, 5))).toBe("%PDF-");
  for (const invalid of ["09486016470", "11111111111", "XX" + cpf, "", cpf + "0"])
    expect(await directReport(db, owner, generation, ref, invalid)).toBeNull();
  expect(await directReport(db, owner, crypto.randomUUID(), ref, cpf)).toBeNull();
  expect(await directReport(db, crypto.randomUUID(), generation, ref, cpf)).toBeNull();
  publication.id = crypto.randomUUID();
  expect(await directReport(db, owner, generation, ref, cpf)).toBeNull();
  const newer = (await directPortfolio(db, owner, generation)).reports[0]!.ref;
  expect(newer).not.toBe(ref);
  titular.document = null;
  expect(await directReport(db, owner, generation, newer, cpf)).toBeNull();
  expect(trace.join(" ")).not.toContain(cpf);
});

it.each([
  { code: "IMP-00015" },
  { code: "IMP-00023" },
  { id: "aa6bcfe3-daff-48a8-b5da-7968fcb68e50" },
  { id: "e5c7fbb5-fc64-447a-b2af-01817517c57b" },
  { core_property_id: "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a" },
  { core_property_id: "828b38a7-9250-48f5-9633-6f11b4183015" },
  { core_owner_id: crypto.randomUUID() },
])("retém a ficha divergente mesmo que o outro identificador tenha mudado %#", async (change) => {
  const { db, project, participant, trace } = setup();
  Object.assign(project, change);
  participant.implementation_id = project.id;
  expect(await directPortfolio(db, owner, generation)).toEqual({
    properties: [],
    reports: [],
    reviewing: true,
  });
  expect(trace.join(" ")).not.toContain("owner_workspace_links");
});

it.each([
  { code: "IMP-00007" },
  { code: "IMP-00024" },
  { core_property_id: "179ea1e1-2512-497b-9d3e-05c4c4c15cd8" },
  { status: "prospect" },
  { operational_status: "implantacao" },
  { core_property_id: null },
  { core_owner_id: null },
])("impede acesso financeiro sem depender apenas do status ou código %#", async (change) => {
  const { db, project, trace } = setup();
  Object.assign(project, change);
  expect((await directPortfolio(db, owner, generation)).reports).toEqual([]);
  expect(trace.join(" ")).not.toContain("owner_workspace_links");
});

it("bloqueia participação conflitante, vínculo duplicado, ausência de titular ou leitura truncada", async () => {
  for (const mutate of [
    ({ participant }: ReturnType<typeof setup>) => (participant.role = "representante_legal"),
    ({ participant }: ReturnType<typeof setup>) => (participant.owner_id = crypto.randomUUID()),
    ({ tables, participant }: ReturnType<typeof setup>) =>
      tables["implementation_owners"]!.push({ ...participant, id: crypto.randomUUID() }),
    ({ tables, titular }: ReturnType<typeof setup>) =>
      tables["owner_records"]!.push({ ...titular, id: crypto.randomUUID() }),
    ({ tables, project }: ReturnType<typeof setup>) =>
      tables["implementation_projects"]!.push({
        ...project,
        id: crypto.randomUUID(),
        owner_id: crypto.randomUUID(),
      }),
  ]) {
    const fixture = setup();
    mutate(fixture);
    expect(await directPortfolio(fixture.db, owner, generation)).toEqual({
      properties: [],
      reports: [],
      reviewing: true,
    });
  }
  const { db, hooks, tables } = setup();
  tables["implementation_owners"] = [];
  expect((await directPortfolio(db, owner, generation)).reports).toEqual([]);
  hooks.partial = true;
  await expect(directPortfolio(db, owner, generation)).rejects.toThrow();
});

it("preserva acesso por primeiro nome sem documento, conta, vínculo operacional ou ficha", async () => {
  const { db, tables, titular, trace } = setup();
  Object.assign(titular, { document: null, core_owner_id: null, lifecycle_status: "prospect" });
  tables["implementation_projects"] = [];
  tables["implementation_owners"] = [];
  expect(await directPortfolio(db, owner, generation)).toEqual({
    properties: [],
    reports: [],
    reviewing: false,
  });
  expect(trace.join(" ")).not.toMatch(/document|owner_portal_accounts|owner_workspace_links/);
});

it("lê competências além da primeira página de totais sem repetir nem expor reservas", async () => {
  const { db, publication, trace } = setup();
  publication.snapshot.months = Array.from({ length: 7 }, (_, i) => ({
    ...month,
    competence: "2026-0" + (i + 1),
  }));
  const { reports } = await directPortfolio(db, owner, generation);
  expect(reports.map((r) => r.competence)).toEqual(
    publication.snapshot.months.map((m) => m.competence).reverse(),
  );
  expect(trace.filter((q) => q.includes("owner_workspace_links"))).toHaveLength(2);
});

it("nega publicação expirada, revogada, ambígua, de terceiro ou anterior a alterações", async () => {
  for (const mutate of [
    ({ publication }: ReturnType<typeof setup>) => (publication.expires_at = day(1)),
    ({ publication }: ReturnType<typeof setup>) => (publication.revoked_at = day(1)),
    ({ publication }: ReturnType<typeof setup>) => (publication.owner_id = crypto.randomUUID()),
    ({ publication }: ReturnType<typeof setup>) =>
      (publication.snapshot.implementationId = crypto.randomUUID()),
    ({ publication }: ReturnType<typeof setup>) => (publication.snapshot.code = "IMP-81234"),
    ({ publication, tables }: ReturnType<typeof setup>) =>
      tables["owner_workspace_links"]!.push({ ...publication, id: crypto.randomUUID() }),
    ({ project }: ReturnType<typeof setup>) => (project.updated_at = day(1)),
    ({ titular }: ReturnType<typeof setup>) => (titular.updated_at = day(1)),
  ]) {
    const fixture = setup();
    mutate(fixture);
    expect((await directPortfolio(fixture.db, owner, generation)).reports).toEqual([]);
  }
});

it("confere novamente vigência, valores e CPF ao concluir o PDF", async () => {
  for (const mutate of [
    ({ publication }: ReturnType<typeof setup>) => (publication.revoked_at = day(1)),
    ({ publication }: ReturnType<typeof setup>) => (publication.snapshot.months[0]!.balance = 0),
    ({ titular }: ReturnType<typeof setup>) => (titular.document = null),
  ]) {
    const fixture = setup();
    const { db, hooks } = fixture;
    const { ref } = (await directPortfolio(db, owner, generation)).reports[0]!;
    let reads = 0;
    hooks.onLinks = () => {
      if (++reads === 2) mutate(fixture);
    };
    expect(await directReport(db, owner, generation, ref, cpf)).toBeNull();
    expect(reads).toBe(2);
  }
});

it("reconhece o escopo operacional sem consulta de CPF, reservas, publicações ou financeiro", async () => {
  const { db, project, trace, tables } = setup();
  tables["owner_workspace_links"] = [];
  const result = await calendarScope(db, owner, generation);
  expect(result.targets).toEqual([
    {
      ref: result.refs[0],
      propertyId: project.core_property_id,
      subject,
      revision: expect.any(String),
    },
  ]);
  expect(trace.join(" ")).not.toMatch(/document|workspace_links|payout|reservation/);
});
it.each([
  { status: "prospect" },
  { operational_status: "implantacao" },
  { core_owner_id: null },
  { core_property_id: null },
  { code: "IMP-00007" },
  { code: "IMP-00024" },
  { code: "IMP-00023" },
  { code: "IMP-00015" },
  { core_property_id: "179ea1e1-2512-497b-9d3e-05c4c4c15cd8" },
  { core_property_id: "828b38a7-9250-48f5-9633-6f11b4183015" },
  { core_property_id: "8a63f56b-9d47-4c25-809f-6bf54f0b1d9a" },
])("retém o calendário quando o escopo não foi comprovado %#", async (change) => {
  const { db, project } = setup();
  Object.assign(project, change);
  expect((await calendarScope(db, owner, generation)).targets).toEqual([]);
});
it("retém titulares duplicados e participantes ausentes", async () => {
  const { db, titular, tables } = setup();
  tables["owner_records"]!.push({ ...titular, id: crypto.randomUUID() });
  expect((await calendarScope(db, owner, generation)).targets).toEqual([]);
  tables["owner_records"]!.pop();
  tables["implementation_owners"] = [];
  expect((await calendarScope(db, owner, generation)).targets).toEqual([]);
});
