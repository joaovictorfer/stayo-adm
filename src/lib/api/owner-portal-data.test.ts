import { expect, it, vi } from "vitest";
import { listOwnerImplementations } from "./owner-portal-data";

const db = vi.hoisted(() => ({
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  order: vi.fn(),
}));
vi.mock("./supabase-client", () => ({ getSupabaseBrowserClient: () => db }));

it("restringe a carteira ao titular mesmo diante de RLS mais ampla para a equipe", async () => {
  db.order.mockResolvedValueOnce({
    data: [
      { id: "a", owner_id: "um" },
      { id: "b", owner_id: "um" },
    ],
  });
  const items = await listOwnerImplementations("um");
  expect(items.map((p) => p.id)).toEqual(["a", "b"]);
  expect(db.eq).toHaveBeenCalledWith("owner_id", "um");
  expect(db.select.mock.calls[0]![0]).not.toMatch(/\*|notes|responsible_user_id/);
  db.order.mockResolvedValueOnce({ data: [{ owner_id: "um" }, { owner_id: "outro" }] });
  await expect(listOwnerImplementations("um")).rejects.toThrow();
  await expect(listOwnerImplementations("")).rejects.toThrow();
});
it("distingue uma falha de conexão de uma carteira realmente vazia", async () => {
  db.order.mockResolvedValueOnce({ error: new Error("offline"), data: null });
  await expect(listOwnerImplementations("um")).rejects.toThrow("offline");
  db.order.mockResolvedValueOnce({ data: [] });
  await expect(listOwnerImplementations("um")).resolves.toEqual([]);
});
