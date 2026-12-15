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
    if (name === "c1_review_scope") return reply(active);
    throw new Error("RPC fora da simulação");
  });
  admin.rpc.mockImplementation((name: string) => {
    if (name === "op_staff_link_ctx") return reply(id(10));
    if (name === "c1_review_scope") return reply(active);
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
      "admin_publish_owner_workspace",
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
          : name === "admin_publish_owner_workspace"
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
      auth.supabase.rpc.mock.calls.filter(([name]) => name === "admin_publish_owner_workspace"),
    ).toHaveLength(1);
  });

  it("revalida acesso por conta e consulta de documento após a autorização original", async () => {
    auth.supabase.from.mockReturnValue(records({ role: "titular" }));
    auth.supabase.rpc
      .mockReturnValueOnce(reply(snapshot(id(2))))
      .mockReturnValueOnce(reply("simulado"));
    await expect(call(readAccountOwnerWorkspace, { implementationId: id(2) })).resolves.toBeNull();
    await expect(call(revealOwnerGuestCpf, { token, reservationId: id(5) })).resolves.toBeNull();
  });

  it("evita assinar capa por link em revisão e falha fechado com escopo ilegível", async () => {
    resolveLink.mockReturnValue(reply(snapshot(id(1))));
    await expect(call(readOwnerWorkspace, { token })).resolves.toBeNull();
    admin.rpc.mockReturnValueOnce(reply(null));
    await expect(call(readOwnerWorkspace, { token })).rejects.toThrow(REVIEW_UNAVAILABLE);
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("reconfere ao liberar o resultado e permite retomada após reversão", async () => {
    resolveLink.mockReturnValue(reply(snapshot(id(1))));
    const off = reply(inactiveScope);
    admin.rpc
      .mockReturnValueOnce(off)
      .mockReturnValueOnce(reply(null))
      .mockReturnValueOnce(reply(active));
    await expect(call(readOwnerWorkspace, { token })).resolves.toBeNull();
    admin.rpc.mockReturnValueOnce(off).mockReturnValueOnce(reply(null)).mockReturnValueOnce(off);
    await expect(call(readOwnerWorkspace, { token })).resolves.toMatchObject(snapshot(id(1)));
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
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("não envia a foto se a contenção começa após conferir o checklist", async () => {
    admin.from.mockReturnValue(records({ id: item, task_id: id(7), status: "em_andamento" }));
    admin.rpc.mockImplementation((name: string) => {
      if (name === "op_staff_link_ctx") return reply(id(10));
      if (name === "c1_review_scope") return reply(inactiveScope);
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
