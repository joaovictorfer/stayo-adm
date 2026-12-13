import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canEditOwnerNotes, ownerNoteQuery, OwnerNoteConflict, saveOwnerNote } from "./owner-notes";

const db = vi.hoisted(() => ({
  get: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock("./supabase-client", () => ({ getSupabaseBrowserClient: db.get }));
const original = { ownerId: "A", content: "Inicial", updatedAt: "2026-01-01T12:00:00Z" };
const saved = { owner_id: "A", content: "Atualizada", updated_at: "2026-01-02T12:00:00Z" };
const fetchNote = () => new QueryClient().fetchQuery(ownerNoteQuery("A", "equipe"));

beforeEach(() => {
  vi.clearAllMocks();
  db.get.mockReturnValue(db);
  db.rpc.mockResolvedValue({ data: true, error: null });
  for (const step of [db.from, db.update, db.insert, db.select, db.eq]) step.mockReturnValue(db);
  db.maybeSingle.mockResolvedValue({ data: saved, error: null });
});
describe("Notas internas", () => {
  it("distingue nota ausente de acesso negado e de serviço desconectado", async () => {
    db.get.mockReturnValueOnce(null);
    await expect(fetchNote()).rejects.toThrow(/desconectadas/);
    db.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(fetchNote()).rejects.toThrow(/permissão/);
    expect(db.from).not.toHaveBeenCalled();
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(fetchNote()).resolves.toBeNull();
    expect(db.from).toHaveBeenCalledWith("owner_notes");
    expect(db.eq).toHaveBeenCalledWith("owner_id", "A");
    expect(ownerNoteQuery("A", "equipe").queryKey).not.toEqual(
      ownerNoteQuery("A", "outra").queryKey,
    );
  });
  it("protege a consulta cruzada e a mensagem de erro", async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: { ...saved, owner_id: "B" }, error: null });
    await expect(fetchNote()).rejects.toThrow(/indisponível/);
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: "segredo" } });
    await expect(fetchNote()).rejects.toThrow("Não foi possível ler a nota interna.");
    await expect(saveOwnerNote("B", original, "Atualizada")).rejects.toBeInstanceOf(
      OwnerNoteConflict,
    );
    expect(db.update).not.toHaveBeenCalled();
  });
  it("exige perfil comercial ou administrador ativo para salvar", async () => {
    const profile = { id: "1", fullName: "Equipe", role: "commercial" as const, active: true };
    expect(canEditOwnerNotes(profile)).toBe(true);
    expect(canEditOwnerNotes({ ...profile, active: false })).toBe(false);
    expect(canEditOwnerNotes({ ...profile, role: "operations" })).toBe(false);
    expect(canEditOwnerNotes(null)).toBe(false);
    db.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(saveOwnerNote("A", original, "Atualizada")).rejects.toThrow(/permissão/);
    expect(db.rpc).toHaveBeenCalledWith("has_admin_role", {
      roles: ["super_admin", "admin", "commercial"],
    });
    expect(db.from).not.toHaveBeenCalled();
  });
  it("atualiza somente a versão lida da nota", async () => {
    await expect(saveOwnerNote("A", original, saved.content)).resolves.toEqual({
      ownerId: "A",
      content: saved.content,
      updatedAt: saved.updated_at,
    });
    expect(db.eq).toHaveBeenCalledWith("owner_id", "A");
    expect(db.eq).toHaveBeenCalledWith("updated_at", original.updatedAt);
    expect(db.update).toHaveBeenCalledWith({ content: saved.content });
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await expect(saveOwnerNote("A", original, "Nova")).rejects.toBeInstanceOf(OwnerNoteConflict);
  });
  it("evita sobrescrever a primeira nota criada por outra sessão", async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    await expect(saveOwnerNote("A", null, "Nova")).rejects.toBeInstanceOf(OwnerNoteConflict);
    expect(db.insert).toHaveBeenCalledWith({ owner_id: "A", content: "Nova" });
    expect(db.update).not.toHaveBeenCalled();
  });
});
