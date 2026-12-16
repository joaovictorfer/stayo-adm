import { describe, expect, it, vi } from "vitest";

import {
  checkReadinessTransition,
  applyReadinessOverride,
  requiresReadinessJustification,
  computeProgress,
  computeReadiness,
  nextImplementationCode,
} from "./implementation-status";
import type { ImplementationItemStatus } from "../types/core";

function item(
  status: ImplementationItemStatus,
  mandatory = false,
  blocker = false,
  readinessOverrideAt: string | null = null,
) {
  return { status, mandatory, blocker, readinessOverrideAt };
}

describe("computeProgress", () => {
  it("returns 0/0/0 for an empty checklist", () => {
    expect(computeProgress([])).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it("ignores itens não_aplicável e pulado no total", () => {
    const items = [item("concluido"), item("pendente"), item("nao_aplicavel"), item("pulado")];
    expect(computeProgress(items)).toEqual({ done: 1, total: 2, percent: 50 });
  });

  it("arredonda a porcentagem", () => {
    const items = [item("concluido"), item("pendente"), item("pendente")];
    expect(computeProgress(items).percent).toBe(33);
  });
});

describe("computeReadiness", () => {
  it("retorna nao_avaliada com ready false para um checklist vazio", () => {
    expect(computeReadiness([])).toEqual({
      ready: false,
      state: "nao_avaliada",
      pendingBlockers: 0,
      pendingMandatory: 0,
    });
  });

  it("está apta quando não há bloqueador nem obrigatório pendente", () => {
    const items = [item("concluido", true, true), item("pendente")];
    expect(computeReadiness(items)).toEqual({
      ready: true,
      state: "apta",
      pendingBlockers: 0,
      pendingMandatory: 0,
    });
  });

  it("não fica apta com um único bloqueador pendente, mesmo com o resto concluído", () => {
    const items = [
      item("concluido"),
      item("concluido"),
      item("concluido"),
      item("pendente", false, true),
    ];
    const progress = computeProgress(items);
    const readiness = computeReadiness(items);
    expect(progress.percent).toBe(75);
    expect(readiness.ready).toBe(false);
    expect(readiness.state).toBe("bloqueada");
    expect(readiness.pendingBlockers).toBe(1);
  });

  it("conta obrigatórios pendentes separadamente de bloqueadores", () => {
    const items = [item("pendente", true, false), item("bloqueado", false, true)];
    expect(computeReadiness(items)).toEqual({
      ready: false,
      state: "bloqueada",
      pendingBlockers: 1,
      pendingMandatory: 1,
    });
  });

  it("retorna com_pendencias apenas para itens obrigatórios pendentes sem bloqueadores", () => {
    const items = [item("pendente", true, false), item("concluido", false, true)];
    expect(computeReadiness(items)).toEqual({
      ready: false,
      state: "com_pendencias",
      pendingBlockers: 0,
      pendingMandatory: 1,
    });
  });

  it("item pulado bloqueador continua impedindo a prontidão (pulado não é resolvido)", () => {
    const items = [item("concluido"), item("pulado", false, true)];
    const readiness = computeReadiness(items);
    expect(readiness.ready).toBe(false);
    expect(readiness.state).toBe("bloqueada");
    expect(readiness.pendingBlockers).toBe(1);
  });

  it("item pulado com override formal de prontidão deixa de bloquear", () => {
    const items = [item("concluido"), item("pulado", false, true, "2026-01-01T00:00:00.000Z")];
    expect(computeReadiness(items)).toEqual({
      ready: true,
      state: "apta",
      pendingBlockers: 0,
      pendingMandatory: 0,
    });
  });
});

describe("nextImplementationCode", () => {
  it("começa em IMP-00001 quando não há códigos existentes", () => {
    expect(nextImplementationCode([])).toBe("IMP-00001");
  });

  it("incrementa a partir do maior número existente", () => {
    expect(nextImplementationCode(["IMP-00001", "IMP-00003", "IMP-00002"])).toBe("IMP-00004");
  });

  it("ignora códigos em formato inesperado", () => {
    expect(nextImplementationCode(["IMP-00005", "lixo"])).toBe("IMP-00006");
  });
});

describe("prontidão da implantação e do inventário", () => {
  const supply = {
    module: "enxoval",
    blocks_readiness: true,
    status: "pendente" as const,
    required_qty: 2,
    existing_qty: 1,
  };

  it("exige justificativa antes de dispensar um item crítico, inclusive pulado", () => {
    expect(requiresReadinessJustification(item("pendente", true), "nao_aplicavel")).toBe(true);
    expect(requiresReadinessJustification(item("pulado", false, true), "nao_aplicavel")).toBe(true);
    expect(requiresReadinessJustification(item("pendente"), "nao_aplicavel")).toBe(false);
    expect(requiresReadinessJustification(item("pendente", true), "concluido")).toBe(false);
  });

  it("mantém o progresso completo com um bloqueador de inventário", () => {
    const checklist = [item("concluido")];
    expect(computeProgress(checklist).percent).toBe(100);
    expect(computeReadiness(checklist, [supply])).toEqual({
      ready: false,
      state: "bloqueada",
      pendingBlockers: 1,
      pendingMandatory: 0,
    });
    expect(computeReadiness([], [supply]).state).toBe("bloqueada");
  });
  it("soma bloqueios, respeitando quantidades, dispensas e override de pulado", () => {
    const checklist = [item("pulado", false, true), item("pulado", true, true, "2026-09-04")];
    expect(
      computeReadiness(checklist, [
        supply,
        { ...supply, status: "nao_aplicavel" },
        { ...supply, existing_qty: 2 },
        { ...supply, module: "faltante", status: "instalado" },
      ]).pendingBlockers,
    ).toBe(2);
  });

  it.each(["pronto_para_operacao", "ativo"] as const)(
    "revalida antes de marcar %s",
    async (target) => {
      expect(
        await checkReadinessTransition(target, async () => computeReadiness([], [supply])),
      ).toMatch(/bloqueios/);
      expect(
        await checkReadinessTransition(target, async () =>
          computeReadiness([item("pendente", true)]),
        ),
      ).toMatch(/obrigatórios/);
      expect(
        await checkReadinessTransition(target, async () => {
          throw new Error("offline");
        }),
      ).toMatch(/conferir/);
      expect(
        await checkReadinessTransition(target, async () => computeReadiness([], [])),
      ).toBeNull();
      expect(
        await checkReadinessTransition(target, async () =>
          computeReadiness([item("concluido")], [{ ...supply, status: "nao_aplicavel" }]),
        ),
      ).toBeNull();
    },
  );
  it("não trava etapas intermediárias em caso de indisponibilidade", async () => {
    expect(
      await checkReadinessTransition("planejamento", async () => {
        throw new Error("offline");
      }),
    ).toBeNull();
  });
});

describe("autorização da prontidão", () => {
  const input = { itemId: "item-1", reason: " Fora de escopo ", by: " Equipe ", dismissing: true };

  it("não desbloqueia o item sem justificar e auditar", async () => {
    const audit = vi.fn().mockRejectedValue(new Error("falha de auditoria"));
    const update = vi.fn();
    await expect(applyReadinessOverride({ ...input, reason: " " }, audit, update)).rejects.toThrow(
      "incompleto",
    );
    expect(audit).not.toHaveBeenCalled();
    await expect(applyReadinessOverride(input, audit, update)).rejects.toThrow("auditoria");
    expect(update).not.toHaveBeenCalled();
  });

  it("falha na atualização deixa somente a autorização e não confirma liberação", async () => {
    const audit = vi.fn().mockResolvedValue({});
    const update = vi.fn().mockRejectedValue(new Error("falha do item"));
    await expect(applyReadinessOverride(input, audit, update)).rejects.toThrow("falha do item");
    expect(audit).toHaveBeenCalledExactlyOnceWith({
      actorId: null,
      event: "readiness.override_authorized",
      entityType: "implementation-item",
      entityId: "item-1",
      metadata: { by: "Equipe", reason: "Fora de escopo", targetStatus: "nao_aplicavel" },
    });
    expect(audit).toHaveBeenCalledBefore(update);
  });

  it("mantém o status do item pulado e registra justificativa, autor e data", async () => {
    const audit = vi.fn().mockResolvedValue({});
    const update = vi.fn().mockResolvedValue({ id: "item-1" });
    await applyReadinessOverride({ ...input, dismissing: false }, audit, update);
    expect(update).toHaveBeenCalledExactlyOnceWith("item-1", {
      readinessOverrideReason: "Fora de escopo",
      readinessOverrideBy: "Equipe",
      readinessOverrideAt: expect.any(String),
    });
  });
});
