import { describe, expect, it, vi } from "vitest";
import { createCloudImplementationApi } from "./cloud-implementations";
const { client } = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("./supabase-client", () => ({ getSupabaseBrowserClient: client }));
function fixture() {
  const project = {
    id: "local",
    core_property_id: "property",
    core_owner_id: "owner",
    updated_at: "v1",
  };
  const read = vi.fn(async () => ({ data: project, error: null }));
  const write = {
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: async () => ({ data: project, error: null }),
  };
  const update = vi.fn(() => write);
  client.mockReturnValue({
    from: () => ({ update, select: () => ({ eq: () => ({ maybeSingle: read }) }) }),
  });
  return { read, write, update, api: createCloudImplementationApi() };
}
describe("edição da ficha sem alterar o vínculo", () => {
  it("preserva o cadastro inicial com o titular local e sem UUID do Core", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: { id: "local", owner_id: "titular" }, error: null });
    const from = vi.fn(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
    }));
    client.mockReturnValue({ rpc, from });
    const input = {
      ownerId: "titular",
      condominiumName: "Condomínio de teste",
      unit: "A206",
      corePropertyId: null,
      coreOwnerId: null,
    };
    await expect(createCloudImplementationApi().create(input)).resolves.toMatchObject({
      ownerId: "titular",
      corePropertyId: null,
    });
    expect(rpc).toHaveBeenCalledWith("admin_create_implementation", { p_data: input });
    expect(from).toHaveBeenCalledWith("owner_records");
  });
  it.each([
    { corePropertyId: "other" },
    { corePropertyId: null },
    { coreOwnerId: "other" },
    { coreOwnerId: null },
  ])("recusa a substituição ou remoção do vínculo (%j)", async (patch) => {
    const f = fixture();
    await expect(f.api.update("local", patch)).rejects.toThrow(/vínculo/);
    expect(f.update).not.toHaveBeenCalled();
  });
  it("aceita formulário com os mesmos IDs, grava somente os campos comerciais e confere a versão", async () => {
    const f = fixture();
    await f.api.update("local", {
      corePropertyId: "property",
      coreOwnerId: "owner",
      notes: "Teste",
    });
    expect(f.update).toHaveBeenCalledWith({ notes: "Teste" });
    expect(f.write.eq).toHaveBeenCalledWith("updated_at", "v1");
  });
  it("não cria leitura ou escrita adicional ao ajustar outros campos", async () => {
    const f = fixture();
    await f.api.update("local", { capacity: 6 });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledWith({ capacity: 6 });
    expect(f.update).toHaveBeenCalledOnce();
  });
});
