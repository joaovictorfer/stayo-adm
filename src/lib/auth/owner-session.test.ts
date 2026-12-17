import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getOwnerPortalAccount, useOwnerSession } from "./owner-session";

const harness = vi.hoisted(() => ({
  effect: undefined as undefined | (() => void | (() => void)),
  listener: undefined as undefined | ((event: string, session: unknown) => void),
  getSession: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  read: vi.fn(),
  setState: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock("react", () => ({
  useState: () => [0, harness.setState],
  useEffect: (effect: typeof harness.effect) => {
    harness.effect = effect;
  },
}));
vi.mock("../api/supabase-client", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseBrowserClient: () => ({
    auth: {
      getSession: harness.getSession,
      onAuthStateChange: (listener: typeof harness.listener) => {
        harness.listener = listener;
        return { data: { subscription: { unsubscribe: harness.unsubscribe } } };
      },
    },
    from: harness.from,
  }),
}));

const id = "15d01bfe-05ca-4b83-9ae8-2990872cd281";
const owner = "38af2cc9-901b-4393-99c2-b9e226e86b17";
const other = "cf7d5237-b857-4333-9211-b02793ed7e68";
const session = { user: { id } };
const record = { id: owner, lifecycle_status: "ativo" };
const row = {
  id,
  owner_id: owner,
  role: "titular",
  share_percent: null,
  created_at: "2026-12-15T12:00:00Z",
  owner_records: record,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  harness.getSession.mockResolvedValue({ data: { session } });
  harness.from.mockReturnValue({ select: harness.select });
  harness.select.mockReturnValue({ eq: harness.eq });
  harness.eq.mockReturnValue({ maybeSingle: harness.read });
  harness.read.mockResolvedValue({ data: row });
});

afterEach(() => {
  vi.useRealTimers();
});

it.each(["titular", "coproprietario", "representante_legal"])(
  "no login direto permite somente o vínculo da sessão para %s",
  async (role) => {
    const share = role === "coproprietario" ? 20 : null;
    for (const lifecycle_status of ["prospect", "ativo"]) {
      harness.read.mockResolvedValueOnce({
        data: {
          ...row,
          role,
          share_percent: share,
          owner_records: { ...record, lifecycle_status },
        },
      });
      await expect(getOwnerPortalAccount(id)).resolves.toEqual({
        id,
        ownerId: owner,
        role,
        sharePercent: share,
        createdAt: row.created_at,
      });
    }
    expect(harness.from).toHaveBeenCalledWith("owner_portal_accounts");
    expect(harness.select).toHaveBeenCalledWith(
      "id,owner_id,role,share_percent,created_at,owner_records!inner(id,lifecycle_status)",
    );
    expect(harness.eq).toHaveBeenCalledWith("id", id);
  },
);

it("recusa conta alheia, inativa, sem papel autorizado ou sem correspondência", async () => {
  await expect(getOwnerPortalAccount("inválido")).resolves.toBeNull();
  expect(harness.from).not.toHaveBeenCalled();
  for (const data of [
    null,
    { ...row, id: other },
    { ...row, role: null },
    { ...row, role: "admin" },
    { ...row, owner_records: null },
    { ...row, owner_id: other },
    { ...row, owner_records: { ...record, lifecycle_status: "inativo" } },
  ]) {
    harness.read.mockResolvedValueOnce({ data });
    await expect(getOwnerPortalAccount(id)).resolves.toBeNull();
  }
});

function deferredRead() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function OwnerSessionProbe() {
  useOwnerSession();
  return harness.effect?.();
}

it("não restaura uma sessão inicial atrasada após a saída", async () => {
  const initial = deferredRead();
  harness.getSession.mockReturnValueOnce(initial.promise);
  OwnerSessionProbe();
  harness.listener?.("SIGNED_OUT", null);
  initial.resolve({ data: { session } });
  await vi.runAllTimersAsync();
  expect(harness.read).not.toHaveBeenCalled();
  expect(harness.setState).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "unauthenticated", account: null }),
  );
});

it("ignora o vínculo anterior ao trocar de sessão ou sair", async () => {
  const late = deferredRead();
  harness.read.mockReturnValueOnce(late.promise);
  OwnerSessionProbe();
  await vi.runAllTimersAsync();
  expect(harness.read).toHaveBeenCalledTimes(1);
  const next = { user: { id: other } };
  harness.read.mockResolvedValueOnce({ data: { ...row, id: other } });
  harness.listener?.("SIGNED_IN", next);
  expect(harness.setState).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "loading", account: null }),
  );
  await vi.runAllTimersAsync();
  late.resolve({ data: row });
  await vi.runAllTimersAsync();
  expect(harness.setState).toHaveBeenLastCalledWith(
    expect.objectContaining({
      status: "authenticated",
      session: next,
      account: expect.objectContaining({ id: other }),
    }),
  );
  harness.listener?.("TOKEN_REFRESHED", next);
  harness.listener?.("SIGNED_OUT", null);
  await vi.runAllTimersAsync();
  expect(harness.read).toHaveBeenCalledTimes(2);
  expect(harness.setState).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "unauthenticated", account: null }),
  );
});

it("descarta leitura após desmontagem e revalida a elegibilidade na renovação", async () => {
  const cleanup = OwnerSessionProbe();
  await vi.runAllTimersAsync();
  harness.read.mockResolvedValueOnce({ data: null });
  harness.listener?.("TOKEN_REFRESHED", session);
  await vi.runAllTimersAsync();
  expect(harness.setState).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: "unlinked", account: null }),
  );
  harness.listener?.("SIGNED_IN", session);
  if (typeof cleanup === "function") cleanup();
  await vi.runAllTimersAsync();
  expect(harness.unsubscribe).toHaveBeenCalledOnce();
  expect(harness.read).toHaveBeenCalledTimes(2);
});

it.each(["sessão", "conta"])(
  "trata falha de %s separadamente de ausência de vínculo",
  async (source) => {
    const read = source === "sessão" ? harness.getSession : harness.read;
    read.mockResolvedValueOnce({ error: new Error("interno") });
    OwnerSessionProbe();
    await vi.runAllTimersAsync();
    expect(harness.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "error", account: null, retry: expect.any(Function) }),
    );
  },
);
