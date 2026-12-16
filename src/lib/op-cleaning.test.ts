import { describe, expect, it } from "vitest";
import { cleaningStatus, matchesCleaningState } from "./op-cleaning";

const res = [{ checkin: "2026-11-10", checkout: "2026-11-15" }];
describe("cleaningStatus", () => {
  it("fica sujo depois da saída sem limpeza", () =>
    expect(cleaningStatus(res, [], "2026-11-16").state).toBe("sujo"));
  it("limpeza no dia da saída ou depois deixa pronto", () =>
    expect(
      cleaningStatus(res, [{ dueDate: "2026-11-15", status: "concluida" }], "2026-11-16").state,
    ).toBe("pronto"));
  it("sem nova reserva continua pronto", () =>
    expect(
      cleaningStatus(res, [{ dueDate: "2026-11-16", status: "concluida" }], "2026-11-30").state,
    ).toBe("pronto"));
  it("nova reserva que sai exige limpar de novo", () => {
    const two = [...res, { checkin: "2026-11-20", checkout: "2026-11-22" }];
    expect(
      cleaningStatus(two, [{ dueDate: "2026-11-16", status: "concluida" }], "2026-11-23").state,
    ).toBe("sujo");
  });
  it("hóspede hospedado aparece como ocupado", () =>
    expect(cleaningStatus(res, [], "2026-11-12").state).toBe("ocupado"));
  it("marcar sujo cria limpeza pendente que vale até ser concluída", () =>
    expect(
      cleaningStatus(
        [],
        [
          { dueDate: "2026-11-01", status: "concluida" },
          { dueDate: "2026-11-17", status: "pendente" },
        ],
        "2026-11-17",
      ).state,
    ).toBe("sujo"));
  it("limpeza pendente futura não suja hoje", () =>
    expect(
      cleaningStatus(
        res,
        [
          { dueDate: "2026-11-15", status: "concluida" },
          { dueDate: "2026-11-22", status: "pendente" },
        ],
        "2026-11-17",
      ).state,
    ).toBe("pronto"));
});

describe("ocupação e limpeza no mesmo dia", () => {
  const today = "2026-11-15";
  const done = { dueDate: today, status: "concluida" };
  const open = { dueDate: today, status: "pendente" };
  const turnover = [...res, { checkin: today, checkout: "2026-11-20" }];

  it("uma solicitação não é resolvida por outra rotina concluída na mesma data", () => {
    expect(cleaningStatus(res, [done, open], today).state).toBe("sujo");
    expect(cleaningStatus(res, [open, done], today).state).toBe("sujo");
    expect(cleaningStatus(res, [done, { ...open, status: "cancelada" }], today).state).toBe(
      "pronto",
    );
  });

  it("a virada com limpeza pendente aparece nos dois filtros até concluir", () => {
    const status = cleaningStatus(turnover, [open], today);
    expect(matchesCleaningState(status, "ocupado")).toBe(true);
    expect(matchesCleaningState(status, "sujo")).toBe(true);
    expect(matchesCleaningState(status, "pronto")).toBe(false);
    expect(cleaningStatus(turnover, [done], today)).toMatchObject({
      occupied: true,
      state: "ocupado",
    });
  });

  it("uma tarefa em andamento continua visível mesmo após outra conclusão", () => {
    const ongoing = { dueDate: "2026-11-14", status: "em_andamento" };
    expect(cleaningStatus([], [ongoing, done], today).state).toBe("sujo");
  });

  it("a limpeza futura da hospedagem nova não suja o imóvel na entrada", () => {
    const future = { ...open, dueDate: "2026-11-20" };
    expect(cleaningStatus(turnover, [done, future], today)).toMatchObject({
      occupied: true,
      state: "ocupado",
    });
  });
});
