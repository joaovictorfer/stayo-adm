import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const admin = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  storage: { from: vi.fn() },
}));
const resolveLink = vi.hoisted(() => vi.fn());

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: resolveLink }) }));

import {
  prepareOwnerWorkspace,
  publishOwnerWorkspace,
  readAccountOwnerWorkspace,
  readOwnerWorkspace,
  revealOwnerGuestCpf,
} from "./owner-workspace.functions";
import { checkMyItem, getMyDay, setMyTaskStatus, uploadMyPhoto } from "./my-day.functions";
import { REVIEW_MESSAGE, REVIEW_UNAVAILABLE } from "./c1-review";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const active = {
  active: true,
  implementation_ids: [id(1), id(2)],
  core_property_ids: [id(3), id(4)],
  reservation_ids: [id(5)],
  central_reservation_ids: [id(6)],
  task_ids: [id(7)],
};
const inactiveScope = {
  active: false,
  implementation_ids: [],
  core_property_ids: [],
  reservation_ids: [],
  central_reservation_ids: [],
  task_ids: [],
};
const free = id(8);
const item = id(9);
const token = "a".repeat(64);
const reply = (data: unknown) => ({ data, error: null });
const auth = {
  userId: "simulado",
  supabase: { rpc: vi.fn(), from: vi.fn() },
};
const snapshot = (implementationId: string) => ({
  implementationId,
  propertyName: "Unidade simulada",
  code: "IMP-SIM",
  situation: "operacao",
  publishedAt: "2026-12-01T12:00:00Z",
  fee: 20,
  history: [],
  months: [],
});
const call = (handler: unknown, data: unknown) =>
  (handler as (req: unknown) => Promise<unknown>)({ context: auth, data });

function records(value: unknown) {
  const q = {
    select: () => q,
    eq: () => q,
    in: () => q,
    neq: () => q,
    gte: () => q,
    lte: () => q,
    not: () => q,
    order: () => q,
    range: () => q,
    single: () => reply(value),
    maybeSingle: () => reply(value),
    then: (resolve: (result: unknown) => void) => resolve(reply(value)),
  };
  return q;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://simulado.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "simulado");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Rede desabilitada");
    }),
  );
  auth.supabase.rpc.mockImplementation((name: string) => {
    if (name === "has_admin_role") return reply(true);
    if (name === "c1_financial_scope") return reply(active);
    throw new Error("RPC fora da simulação");
  });
  admin.rpc.mockImplementation((name: string) => {
    if (name === "op_staff_link_ctx") return reply(id(10));
    if (name === "c1_external_scope") return reply(active);
    throw new Error("RPC fora da simulação");
  });
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("C1 no portal de repasses", () => {
  it("recusa a preparação ao resolver o UUID Core protegido em uma ficha diferente", async () => {
    auth.supabase.from.mockReturnValue(
      records({ id: free, owner_id: id(11), core_property_id: id(3) }),
    );
    await expect(call(prepareOwnerWorkspace, { implementationId: free })).rejects.toThrow(
      REVIEW_MESSAGE,
    );
    expect(auth.supabase.from).toHaveBeenCalledTimes(1);
  });

  it("nega publicação iniciada de uma prévia antiga ou com reserva protegida em outra ficha", async () => {
    await expect(call(publishOwnerWorkspace, { snapshot: snapshot(id(1)) })).rejects.toThrow(
      REVIEW_MESSAGE,
    );
    const mixed = { ...snapshot(free), months: [{ reservations: [{ id: id(5) }] }] };
    await expect(call(publishOwnerWorkspace, { snapshot: mixed })).rejects.toThrow(REVIEW_MESSAGE);
    expect(auth.supabase.rpc.mock.calls.map(([name]) => name)).not.toContain(
      "admin_publish_owner_workspace_v12",
    );
  });

  it("reconstrói a prévia de imóvel liberado e rejeita conteúdo alterado pelo cliente", async () => {
    auth.supabase.from.mockImplementation((table: string) => {
      if (table === "implementation_projects")
        return records({
          id: free,
          core_property_id: id(12),
          owner_id: id(11),
          nickname: "Unidade simulada",
          code: "IMP-SIM",
          operational_status: "operacao",
        });
      if (table === "implementation_contract_conditions")
        return records({ administration_fee: 20 });
      return records([]);
    });
    auth.supabase.rpc.mockImplementation((name: string) =>
      reply(
        name === "has_admin_role"
          ? true
          : name === "admin_publish_owner_workspace_v12"
            ? id(13)
            : active,
      ),
    );
    await expect(
      call(publishOwnerWorkspace, { snapshot: { ...snapshot(free), fee: 25 } }),
    ).rejects.toThrow("prévia");
    await expect(call(publishOwnerWorkspace, { snapshot: snapshot(free) })).resolves.toMatchObject({
      id: id(13),
    });
    expect(
      auth.supabase.rpc.mock.calls.filter(([name]) => name === "admin_publish_owner_workspace_v12"),
    ).toHaveLength(1);
  });

  it("nega a ficha em revisão pela conta e mantém o acesso a documento desabilitado", async () => {
    auth.supabase.from.mockReturnValue(records({ role: "titular" }));
    auth.supabase.rpc.mockReturnValueOnce(reply(snapshot(id(2))));
    await expect(call(readAccountOwnerWorkspace, { implementationId: id(2) })).resolves.toBeNull();
    for (const reservationId of [id(5), id(12)]) {
      await expect(call(revealOwnerGuestCpf, { token, reservationId })).resolves.toBeNull();
    }
    expect(auth.supabase.rpc.mock.calls.map(([name]) => name)).toEqual([
      "owner_workspace_for_account_v12",
    ]);
    expect(admin.rpc).toHaveBeenCalledWith("c1_external_scope");
  });

  it("restringe os valores à conta e recusa um snapshot antigo retornado pela RPC de link", async () => {
    const old = {
      ...snapshot(free),
      history: [
        {
          id: id(42),
          date: "2026-12-01",
          title: "PRIVATE-MARKER",
          category: "Atualização",
          status: "PRIVATE-MARKER",
        },
      ],
      months: [
        {
          competence: "2026-12",
          total: 100,
          ownerTotal: 80,
          airbnbReceived: 0,
          expenses: 0,
          transferred: 0,
          closingAmount: 80,
          balance: 80,
          reservations: [
            {
              id: id(99),
              code: "PRIVATE-MARKER",
              channel: "direta",
              guestName: "PRIVATE-MARKER",
              cpfMasked: "PRIVATE-MARKER",
              guest_document: "PRIVATE-MARKER",
              checkin: "2026-12-01",
              checkout: "2026-12-02",
              total: 100,
              stayo: 20,
              owner: 80,
              directReceipt: null,
              directConfirmed: false,
            },
          ],
        },
      ],
    };
    resolveLink.mockReturnValue(reply(old));
    admin.rpc.mockImplementation((name: string) => {
      if (name === "implementation_effective_cover") return reply(null);
      if (name === "c1_external_scope") return reply(active);
      throw new Error("RPC fora da simulação");
    });
    auth.supabase.from.mockReturnValue(records({ role: "coproprietario" }));
    auth.supabase.rpc.mockReturnValue(reply(old));
    const fromAccount = await call(readAccountOwnerWorkspace, { implementationId: free });
    await expect(call(readOwnerWorkspace, { token, linkVersion: 12 })).rejects.toThrow(
      "conferir o acesso",
    );
    expect(fromAccount).toMatchObject({
      months: [{ reservations: [{ total: 100, stayo: 20, owner: 80 }] }],
      history: [{ title: "Atualização", status: "registrado" }],
    });
    expect(JSON.stringify(fromAccount)).not.toContain("PRIVATE-MARKER");
    expect(JSON.stringify(fromAccount)).not.toMatch(/guestName|cpfMasked|guest_document/);
  });

  it("mantém os acessos externos em espera durante a retomada operacional", async () => {
    auth.supabase.from.mockReturnValue(records({ role: "titular" }));
    auth.supabase.rpc.mockReturnValue(reply(snapshot(id(2))));
    resolveLink.mockReturnValue(reply(null));
    admin.rpc.mockImplementation((name: string) => {
      if (name === "c1_review_scope") return reply(inactiveScope);
      if (name === "c1_external_scope") return reply(active);
      throw new Error("Não deve assinar ou servir a capa");
    });
    await expect(call(readAccountOwnerWorkspace, { implementationId: id(2) })).resolves.toBeNull();
    await expect(call(readOwnerWorkspace, { token, linkVersion: 12 })).resolves.toBeNull();
    expect(admin.rpc).not.toHaveBeenCalledWith("c1_review_scope");
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("pede autenticação sem encaminhar o token, assinar capa ou usar o serviço privilegiado", async () => {
    resolveLink.mockReturnValue(reply({ authenticationRequired: true }));
    await expect(call(readOwnerWorkspace, { token })).resolves.toBeNull();
    expect(resolveLink).not.toHaveBeenCalled();
    await expect(call(readOwnerWorkspace, { token, linkVersion: 12 })).resolves.toEqual({
      authenticationRequired: true,
    });
    expect(resolveLink).toHaveBeenCalledWith("owner_workspace_resolve_v12", {
      p_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(resolveLink.mock.calls[0]?.[1].p_hash).not.toEqual(token);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.storage.from).not.toHaveBeenCalled();
    resolveLink.mockReturnValue(reply({ authenticationRequired: true, amount: 123 }));
    await expect(call(readOwnerWorkspace, { token, linkVersion: 12 })).rejects.toThrow(
      "conferir o acesso",
    );
  });

  it("recusa respostas da conta com projeto divergente, escopo indisponível ou papel restrito", async () => {
    auth.supabase.from.mockReturnValue(records({ role: "representante_legal" }));
    await expect(call(readAccountOwnerWorkspace, { implementationId: free })).resolves.toBeNull();
    expect(auth.supabase.rpc).not.toHaveBeenCalled();
    auth.supabase.from.mockReturnValue(records({ role: "titular" }));
    auth.supabase.rpc
      .mockReturnValueOnce(reply(snapshot(id(1))))
      .mockReturnValueOnce(reply(snapshot(free)));
    await expect(call(readAccountOwnerWorkspace, { implementationId: free })).resolves.toBeNull();
    admin.rpc.mockReturnValueOnce(reply(null));
    await expect(call(readAccountOwnerWorkspace, { implementationId: free })).rejects.toThrow(
      REVIEW_UNAVAILABLE,
    );
  });

  it("não tenta RPCs legadas com banco anterior", async () => {
    const missing = { data: null, error: { code: "PGRST202" } };
    resolveLink.mockReturnValue(missing);
    auth.supabase.from.mockReturnValue(records({ role: "titular" }));
    auth.supabase.rpc.mockReturnValue(missing);
    await expect(call(readOwnerWorkspace, { token, linkVersion: 12 })).rejects.toThrow(
      "conferir o acesso",
    );
    await expect(call(readAccountOwnerWorkspace, { implementationId: free })).rejects.toThrow(
      "consultar o portal",
    );
    expect(resolveLink.mock.calls.map(([name]) => name)).toEqual(["owner_workspace_resolve_v12"]);
    expect(auth.supabase.rpc.mock.calls.map(([name]) => name)).toEqual([
      "owner_workspace_for_account_v12",
    ]);
    await expect(call(publishOwnerWorkspace, { snapshot: snapshot(free) })).rejects.toThrow();
    expect(auth.supabase.rpc.mock.calls.map(([name]) => name)).not.toContain(
      "admin_publish_owner_workspace",
    );
  });
});

describe("C1 no link do prestador", () => {
  it("mantém tarefas liberadas e não assina as fotos das protegidas", async () => {
    const task = (taskId: string) => ({
      id: taskId,
      title: "Simulada",
      status: "pendente",
      implementation_id: free,
    });
    admin.from.mockImplementation((table: string) => {
      if (table === "op_staff") return records({ name: "Equipe" });
      if (table === "op_task_team") return records([{ task_id: id(7) }, { task_id: id(12) }]);
      if (table === "op_tasks") return records([task(id(7)), task(id(12))]);
      return records([{ id: item, task_id: id(7), photo_path: `${id(7)}/${item}/foto.jpg` }]);
    });
    await expect(
      call(getMyDay, { token, from: "2026-12-01", to: "2026-12-31" }),
    ).resolves.toMatchObject({ name: "Equipe", tasks: [{ id: id(12), items: [] }] });
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("bloqueia por tarefa ou item antes de qualquer escrita ou upload", async () => {
    admin.from.mockReturnValue(records({ id: item, task_id: id(7) }));
    await expect(
      call(setMyTaskStatus, { token, taskId: id(7), status: "concluida" }),
    ).rejects.toThrow(REVIEW_MESSAGE);
    await expect(call(checkMyItem, { token, itemId: item, checked: true })).rejects.toThrow(
      REVIEW_MESSAGE,
    );
    await expect(call(uploadMyPhoto, { token, itemId: item })).rejects.toThrow(REVIEW_MESSAGE);
    expect(admin.rpc).toHaveBeenCalledWith("c1_external_scope");
    expect(admin.rpc).not.toHaveBeenCalledWith("c1_review_scope");
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("a liberação operacional não devolve acesso à tarefa pelo link do prestador", async () => {
    admin.from.mockReturnValue(records({ id: item, task_id: id(7) }));
    admin.rpc.mockImplementation((name: string) => {
      if (name === "op_staff_link_ctx") return reply(id(10));
      if (name === "c1_review_scope") return reply(inactiveScope);
      if (name === "c1_external_scope") return reply(active);
      throw new Error("Não deve começar o envio");
    });
    await expect(call(uploadMyPhoto, { token, itemId: item })).rejects.toThrow(REVIEW_MESSAGE);
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("não envia a foto se a contenção começa após conferir o checklist", async () => {
    admin.from.mockReturnValue(records({ id: item, task_id: id(7), status: "em_andamento" }));
    admin.rpc.mockImplementation((name: string) => {
      if (name === "op_staff_link_ctx") return reply(id(10));
      if (name === "c1_external_scope") return reply(inactiveScope);
      if (name === "c1_begin_upload") return { data: null, error: { message: REVIEW_MESSAGE } };
      throw new Error("RPC fora da simulação");
    });
    await expect(
      call(uploadMyPhoto, { token, itemId: item, base64: "YWFh".repeat(25) }),
    ).rejects.toThrow(REVIEW_MESSAGE);
    expect(admin.rpc).toHaveBeenCalledWith("c1_begin_upload", {
      p_kind: "checklist",
      p_id: item,
    });
    expect(admin.storage.from).not.toHaveBeenCalled();
  });
});
