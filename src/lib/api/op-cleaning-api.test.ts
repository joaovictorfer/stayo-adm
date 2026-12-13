import { beforeEach, describe, expect, it, vi } from "vitest";
import { assignRoutine, markClean, markDirty, type CleaningRoutine } from "./op-cleaning-api";
import { computeOpCosts } from "../op-costs";

const request = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock("../../integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://cleaning.invalid", "test", {
      global: { fetch: request },
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  };
});

const team = [
  { staff_id: "A", name: "A", share: 60, is_lead: true },
  { staff_id: "B", name: "B", share: 40, is_lead: false },
];
const task: CleaningRoutine = {
  id: "routine-1",
  implementationId: "property-1",
  dueDate: "2021-11-15",
  status: "pendente",
  updatedAt: "2021-11-15T08:50:00-03:00",
  amount: 160,
  staffId: "A",
  staffName: "A, B",
  team,
  fromReservation: true,
};

const record = (members = team) => ({
  id: task.id,
  implementation_id: task.implementationId,
  due_date: task.dueDate,
  status: task.status,
  updated_at: task.updatedAt,
  amount: task.amount,
  op_task_team: members.map(({ name, ...m }) => ({ ...m, op_staff: { name } })),
  payout_reservation_id: "stay-1",
});

function reply(data: unknown, status = 200) {
  request.mockResolvedValueOnce(Response.json(data, { status }));
}

function calls() {
  return request.mock.calls.map(([url, opts]) => ({
    table: new URL(String(url)).pathname.split("/").pop(),
    params: Object.fromEntries(new URL(String(url)).searchParams),
    method: opts?.method,
    payload: opts?.body ? JSON.parse(String(opts.body)) : null,
  }));
}

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(async () => Response.json({ code: "unexpected" }, { status: 400 }));
});

describe("Marcar limpo", () => {
  it("mantém o rateio 60/40, id e data da rotina. Uma segunda confirmação não duplica a despesa", async () => {
    reply([record([...team].reverse())]);
    reply([{ id: task.id }]);
    await markClean(task, 160);
    reply([]);
    await expect(markClean(task, 160)).rejects.toThrow(/rotina ou a equipe mudou/);
    expect(calls().filter((c) => c.method !== "GET")).toEqual([
      {
        table: "op_tasks",
        method: "PATCH",
        params: {
          select: "id",
          id: "eq.routine-1",
          implementation_id: "eq.property-1",
          due_date: "eq.2021-11-15",
          updated_at: "eq." + task.updatedAt,
          kind: "eq.limpeza",
          status: "eq.pendente",
        },
        payload: { status: "concluida", amount: 160 },
      },
    ]);
    const costs = computeOpCosts(
      [
        {
          id: task.id,
          title: "Limpeza",
          dueDate: task.dueDate,
          amount: task.amount,
          propertyId: task.implementationId,
          propertyName: "Imóvel",
          status: "concluida",
          team: task.team.map((m) => ({ staffId: m.staff_id, name: m.name, share: m.share })),
        },
      ],
      [],
      "2021-11",
    );
    expect(costs.people.map((p) => p.services)).toEqual([96, 64]);
  });

  it("não conclui a pendência se a estadia foi cancelada após abrir a tela", async () => {
    reply([{ ...record(), inactive: { id: "stay-1" } }]);
    await expect(markClean(task, 160)).rejects.toThrow(/rotina ou a equipe mudou/);
    expect(calls().map((c) => c.method)).toEqual(["GET"]);
    expect(calls()[0]?.params["inactive.missing_amounts"]).toBe(
      "cs.{central_cancelled_or_blocked}",
    );
  });

  it("preserva o bloqueio de checklist sem tentar alterar a equipe", async () => {
    reply([record()]);
    reply({ code: "P0001", message: "checklist_incompleto" }, 400);
    await expect(markClean(task, 160)).rejects.toThrow(/checklist/);
    expect(calls().map((c) => c.table)).toEqual(["op_tasks", "op_tasks"]);
  });

  it("rejeita mudança no rateio entre a apresentação e a conclusão", async () => {
    reply([record(team.map((m) => ({ ...m, share: 50 })))]);
    await expect(markClean(task, 160)).rejects.toThrow(/equipe mudou/);
    expect(calls().map((c) => c.method)).toEqual(["GET"]);
  });

  it("recusa resultado sem linha após atualização concorrente ou restrição de acesso", async () => {
    reply([record()]);
    reply([]);
    await expect(markClean(task, 0)).rejects.toThrow(/equipe mudou/);
    expect(calls()[1]?.payload).toEqual({ status: "concluida", amount: 0 });
  });

  it("não conclui a próxima saída nem aceita valor negativo", async () => {
    await expect(markClean({ ...task, dueDate: "9999-12-31" }, 160)).rejects.toThrow(/data/);
    await expect(markClean(task, -1)).rejects.toThrow(/valor/);
    expect(request).not.toHaveBeenCalled();
  });

  it("bloqueia conclusão de rotina sem equipe ou com divisão incompleta", async () => {
    reply([record([])]);
    await expect(markClean({ ...task, team: [] }, 160)).rejects.toThrow(/Vincule/);
    const partial = team.slice(0, 1);
    reply([record(partial)]);
    await expect(markClean({ ...task, team: partial }, 160)).rejects.toThrow(/100%/);
    expect(calls().map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  it("o atalho não substitui membros de uma rotina já atribuída", async () => {
    reply([record()]);
    await expect(assignRoutine(task, "C")).rejects.toThrow(/própria rotina/);
    expect(calls().map((c) => c.method)).toEqual(["GET"]);
  });

  it("cria somente uma pendência antes do primeiro vínculo e não lança custo se ele falhar", async () => {
    reply(record([]));
    const pending = await markDirty(task.implementationId, task.dueDate, crypto.randomUUID());
    reply([record([])]);
    reply({ code: "42501" }, 403);
    await expect(assignRoutine(pending, "C")).rejects.toThrow(/perfil/);
    expect(calls().map((c) => [c.method, c.table])).toEqual([
      ["POST", "op_tasks"],
      ["GET", "op_tasks"],
      ["POST", "op_task_team"],
    ]);
    expect(calls()[0]?.payload.status).toBe("pendente");
  });
});
