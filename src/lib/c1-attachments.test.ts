import { beforeEach, expect, it, vi } from "vitest";
import { deleteOwnerAttachment, uploadOwnerAttachment } from "./api/attachments";

const { single, upload, remove, insert, drop } = vi.hoisted(() => ({
  single: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  insert: vi.fn(),
  drop: vi.fn(),
}));
vi.mock("./api/supabase-client", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseBrowserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ single }) }), insert, delete: drop }),
    storage: { from: () => ({ upload, remove }) },
  }),
}));

beforeEach(() => vi.resetAllMocks());
it("não chama o Storage com um caminho diferente do metadado", async () => {
  single.mockResolvedValue({ data: { storage_path: "pasta/a" }, error: null });
  await expect(deleteOwnerAttachment("a", "pasta/b")).rejects.toThrow("confirmar o anexo");
  expect(remove).not.toHaveBeenCalled();
  expect(drop).not.toHaveBeenCalled();
});
it("preserva o metadado quando a política impede a remoção do objeto", async () => {
  single.mockResolvedValue({ data: { storage_path: "pasta/a" }, error: null });
  remove.mockResolvedValue({ error: new Error("C1") });
  await expect(deleteOwnerAttachment("a", "pasta/a")).rejects.toThrow("C1");
  expect(drop).not.toHaveBeenCalled();
});
it("inclui a ficha no caminho antes da checagem pelo Storage", async () => {
  upload.mockResolvedValue({ error: new Error("C1") });
  const file = new File(["test"], "test.pdf");
  await expect(
    uploadOwnerAttachment({
      ownerId: "test",
      implementationId: "ficha",
      ownerTaskId: null,
      category: "test",
      file,
    }),
  ).rejects.toThrow("C1");
  expect(upload).toHaveBeenCalledWith(expect.stringMatching(/^test\/ficha\//), file);
  expect(insert).not.toHaveBeenCalled();
});
