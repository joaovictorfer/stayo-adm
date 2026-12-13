import { describe, expect, it, vi } from "vitest";
import { FORM_FIELDS, type FormValues } from "../lib/api/opportunity-form";
import { createOpportunityQueue } from "./use-opportunity-autosave";

vi.mock("../lib/api/supabase-client", () => ({ getSupabaseBrowserClient: vi.fn() }));

const initial = Object.fromEntries(FORM_FIELDS.map((key) => [key, ""])) as FormValues;
const conflict = { field: "nickname", current: "Salvo", mine: "Local" } as const;
const result = { values: { ...initial, nickname: conflict.current }, conflicts: [conflict] };
type Save = Parameters<typeof createOpportunityQueue>[1];

describe("salvamento dos campos da oportunidade", () => {
  it("abrir ou navegar sem editar não grava", async () => {
    const save = vi.fn<Save>();
    const queue = createOpportunityQueue(initial, save);
    expect(await queue.flush()).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("bloqueia avanço, conclusão e novas tentativas até a escolha explícita", async () => {
    const save = vi.fn<Save>().mockResolvedValue(result);
    const queue = createOpportunityQueue(initial, save);
    queue.set("nickname", "Local");
    const first = queue.flush();
    expect(queue.isSaving()).toBe(true);
    expect(await Promise.all([first, queue.flush()])).toEqual([false, false]);
    expect(await queue.flush()).toBe(false);
    expect(queue.hasUnsaved()).toBe(true);
    expect(queue.resolve("nickname", "current")).toBe("Salvo");
    expect(await queue.flush()).toBe(true);
    expect(queue.hasUnsaved()).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("mantém a última digitação e exige nova escolha se o banco mudar outra vez", async () => {
    const save = vi
      .fn<Save>()
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({
        values: { ...initial, nickname: "Outra sessão" },
        conflicts: [{ ...conflict, current: "Outra sessão", mine: "Versão final" }],
      })
      .mockResolvedValueOnce({ values: { ...initial, nickname: "Versão final" }, conflicts: [] });
    const queue = createOpportunityQueue(initial, save);
    queue.set("nickname", "Local");
    const first = queue.flush();
    queue.set("nickname", "Ainda digitando");
    expect(await first).toBe(false);
    expect(queue.conflicts.get("nickname")?.mine).toBe("Ainda digitando");
    queue.set("nickname", "Versão final");
    expect(queue.resolve("nickname", "mine")).toBe("Versão final");
    expect(await queue.flush()).toBe(false);
    expect(save).toHaveBeenLastCalledWith({ nickname: "Versão final" }, { nickname: "Salvo" });
    queue.resolve("nickname", "mine");
    expect(await queue.flush()).toBe(true);
    expect(save).toHaveBeenLastCalledWith(
      { nickname: "Versão final" },
      { nickname: "Outra sessão" },
    );
  });

  it("salva campos independentes sem liberar conflitos e preserva os dados após falha", async () => {
    const save = vi
      .fn<Save>()
      .mockResolvedValueOnce(result)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ values: { ...initial, city: "Cidade" }, conflicts: [] });
    const queue = createOpportunityQueue(initial, save);
    queue.set("nickname", "Local");
    expect(await queue.flush()).toBe(false);
    queue.set("city", "Cidade");
    await expect(queue.flush()).rejects.toThrow("offline");
    expect(await queue.flush()).toBe(false);
    expect(save).toHaveBeenLastCalledWith({ city: "Cidade" }, { city: "" });
    expect(queue.conflicts.get("nickname")).toEqual(conflict);
  });
});
