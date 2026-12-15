import { beforeEach, expect, it, vi } from "vitest";
import { deleteOwnerAttachment, uploadOwnerAttachment } from "./api/attachments";
import { saveExpenseReceipt, uploadChecklistPhoto } from "./c1-assets.functions";
import { applyTemplate, saveTeam } from "./api/op-execution";
import { assignRoutine, markClean } from "./api/op-cleaning-api";

const f = vi.hoisted(() => ({
  single: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insert: vi.fn(),
  drop: vi.fn(),
  update: vi.fn(),
  auth: vi.fn(),
  lease: vi.fn(),
  command: vi.fn(),
  check: vi.fn(),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start/server", () => ({ setResponseHeader: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: f.lease } }));
vi.mock("../integrations/supabase/client", () => ({ supabase: { rpc: f.command } }));
vi.mock("./c1-review-client", () => ({ checkReviewSelection: f.check }));
vi.mock("./api/supabase-client", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseBrowserClient: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const db = {
      from: () => ({
        select: () => ({ eq: () => ({ single: f.single }) }),
        insert: f.insert,
        delete: f.drop,
        update: f.update,
      }),
      rpc: f.auth,
      storage: { from: () => ({ upload: f.upload, remove: f.remove }) },
    };
    const builder = {
      middleware: () => builder,
      validator: (validate: ((v: unknown) => unknown) | { parse: (v: unknown) => unknown }) => ({
        handler:
          (fn: (input: unknown) => unknown) =>
          async ({ data }: { data: unknown }) =>
            fn({
              data: typeof validate === "function" ? validate(data) : validate.parse(data),
              context: { supabase: db, userId: "operator" },
            }),
      }),
    };
    return builder;
  },
}));

const id = (n: number) => "00000000-0000-4000-9000-" + String(n).padStart(12, "0");
const ownerId = id(1),
  fileId = id(2),
  projectId = id(3),
  taskId = id(4),
  itemId = id(5),
  staffId = id(6);
const uploadInput = {
  ownerId,
  implementationId: projectId,
  ownerTaskId: null,
  category: "test",
  file: new File(["test"], "test.pdf"),
};
const error = { error: new Error("falha") };
const ok = (data: unknown) => ({ data, error: null });
beforeEach(() => {
  vi.resetAllMocks();
  f.auth.mockResolvedValue(ok(true));
  f.command.mockResolvedValue(ok(null));
  f.lease.mockImplementation(async (name: string) => ok(name === "c1_begin_upload" ? id(7) : null));
  f.upload.mockResolvedValue(ok({}));
  f.remove.mockResolvedValue(ok([{}]));
  f.insert.mockImplementation(() => ({ select: () => ({ single: f.single }) }));
  f.update.mockImplementation(() => ({
    eq: () => ({ eq: () => ({ select: () => ({ single: f.single }) }) }),
  }));
});
it("não chama o Storage com um caminho diferente do metadado", async () => {
  f.single.mockResolvedValue(ok({ storage_path: "pasta/a" }));
  await expect(deleteOwnerAttachment(fileId, "pasta/b")).rejects.toThrow("confirmar o anexo");
  expect(f.remove).not.toHaveBeenCalled();
  expect(f.drop).not.toHaveBeenCalled();
  expect(f.lease).not.toHaveBeenCalled();
});
it("preserva o metadado quando a política impede a remoção do objeto", async () => {
  f.single.mockResolvedValue(ok({ storage_path: "pasta/a" }));
  f.remove.mockResolvedValue(error);
  await expect(deleteOwnerAttachment(fileId, "pasta/a")).rejects.toThrow("remoção");
  expect(f.drop).not.toHaveBeenCalled();
  expect(f.lease).toHaveBeenCalledOnce();
});
it("confere a origem antes de reservar e enviar o anexo", async () => {
  f.single.mockResolvedValue(ok({ owner_id: ownerId }));
  f.upload.mockResolvedValue(error);
  await expect(uploadOwnerAttachment(uploadInput)).rejects.toThrow("enviar o anexo");
  expect(f.upload).toHaveBeenCalledWith(
    expect.stringContaining(`${ownerId}/${projectId}/`),
    expect.any(File),
  );
  expect(f.insert).not.toHaveBeenCalled();
  expect(f.lease).toHaveBeenCalledWith("c1_begin_upload", { p_kind: "project", p_id: projectId });
  expect(f.lease).toHaveBeenCalledOnce();
});
it("não cria pendência de corte para uma operação recusada pelo perfil", async () => {
  f.auth.mockResolvedValue(ok(false));
  await expect(uploadOwnerAttachment(uploadInput)).rejects.toThrow("restrito");
  expect(f.lease).not.toHaveBeenCalled();
  expect(f.upload).not.toHaveBeenCalled();
});
it("reserva o titular para anexo sem ficha e só libera após a gravação", async () => {
  f.single.mockResolvedValue(ok({ id: fileId }));
  await uploadOwnerAttachment({ ...uploadInput, implementationId: null });
  expect(f.lease).toHaveBeenNthCalledWith(1, "c1_begin_upload", { p_kind: "owner", p_id: ownerId });
  expect(f.lease).toHaveBeenNthCalledWith(2, "c1_end_upload", { p_lease: id(7) });
  expect(f.lease.mock.invocationCallOrder[0]).toBeLessThan(f.upload.mock.invocationCallOrder[0]!);
  expect(f.lease.mock.invocationCallOrder[1]).toBeGreaterThan(
    f.single.mock.invocationCallOrder[0]!,
  );
});
it("mantém a reserva de execução se a foto ficar sem atualização do item", async () => {
  f.single.mockResolvedValueOnce(ok({ task_id: taskId })).mockResolvedValueOnce(error);
  await expect(uploadChecklistPhoto({ data: { taskId, itemId, base64: "Zg==" } })).rejects.toThrow(
    "pendente",
  );
  expect(f.lease).toHaveBeenCalledOnce();
  expect(f.lease).toHaveBeenCalledWith("c1_begin_upload", { p_kind: "checklist", p_id: itemId });
  expect(f.update).toHaveBeenCalledOnce();
});
it("impede envio se o corte ocorre antes de registrar o gasto", async () => {
  f.lease.mockResolvedValue({ error: { message: "Vínculo em revisão" }, data: null });
  await expect(
    saveExpenseReceipt({
      data: {
        implementationId: projectId,
        staffId,
        date: "2026-12-01",
        category: "material",
        amount: 20,
        description: "Gasto",
        receiptBase64: "Zg==",
      },
    }),
  ).rejects.toThrow("Vínculo em revisão");
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.insert).not.toHaveBeenCalled();
});
it("uma única RPC por edição de equipe, modelo, conclusão e atribuição", async () => {
  const team = [{ staff_id: staffId, share: 100, is_lead: true }];
  await saveTeam(taskId, team);
  await applyTemplate(taskId, itemId, false);
  await markClean({
    implementationId: projectId,
    staffId,
    staffName: "ignorado",
    date: "2026-12-01",
    amount: 20,
  });
  await assignRoutine(taskId, staffId, "ignorado");
  expect(f.command.mock.calls).toEqual([
    ["c1_save_team", { p_task: taskId, p_team: team, p_assign: false }],
    ["c1_apply_template", { p_task: taskId, p_template: itemId }],
    [
      "c1_mark_clean",
      { p_project: projectId, p_staff: staffId, p_date: "2026-12-01", p_amount: 20 },
    ],
    ["c1_save_team", { p_task: taskId, p_team: team, p_assign: true }],
  ]);
});
