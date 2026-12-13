import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { operationalCalendarQuery } from "./op-calendar-api";
import { cleaningBoardQuery } from "./op-cleaning-api";
import { opMovementsQuery } from "./op-movements-api";
import { opTasksQuery } from "./op-tasks";
import { taskOpen, taskCancelled, taskDone, taskLate, matchesTaskFilter } from "../op-task-state";
import { webStatus } from "../op-reservation-status";

const request = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock("../../integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://operacao.invalid", "test", {
      global: { fetch: request },
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  };
});

const today = "2026-12-13";
const project = {
  id: "p1",
  code: "IMP-1",
  nickname: "Apto",
  unit: "301",
  condominium_name: "Condo",
};
const base = { implementation_id: project.id, implementation_projects: project };
const stays = [
  { ...base, id: "s1", checkin_date: "2026-12-11", checkout_date: today },
  { ...base, id: "s2", checkin_date: today, checkout_date: "2026-12-14" },
  { ...base, id: "s3", implementation_id: "p2", checkin_date: today, checkout_date: "2026-12-17" },
];
const task = {
  ...base,
  id: "a",
  title: "Limpeza",
  kind: "limpeza",
  status: "pendente",
  due_date: today,
  payout_reservation_id: "s1",
  op_task_team: [
    { staff_id: "first", share: 60, is_lead: true, op_staff: { name: "A" } },
    { staff_id: "second", share: 40, is_lead: false, op_staff: { name: "B" } },
  ],
  responsible_name: "Supervisão",
  amount: 100,
};
const tasks = [
  task,
  { ...task, id: "b", status: "cancelada", due_date: "2026-12-12" },
  { ...task, id: "c", status: "concluida", due_date: "2026-12-12" },
];
const page = (data: unknown[], count = data.length, offset = 0) =>
  Response.json(data, {
    headers: {
      "content-range": data.length
        ? `${offset}-${offset + data.length - 1}/${count}`
        : "*/" + count,
    },
  });

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(async (url) => {
    const endpoint = new URL(String(url)).pathname;
    if (endpoint.endsWith("op_tasks")) return page(tasks);
    if (endpoint.endsWith("payout_reservations")) return page(stays);
    if (endpoint.endsWith("implementation_projects")) return page([project]);
    throw new Error("Consulta inesperada");
  });
});

describe("Agenda, tarefas e limpeza do Admin", () => {
  it("distingue entradas e saídas de reservas das limpezas abertas", async () => {
    const client = new QueryClient();
    const movements = await client.fetchQuery({ ...opMovementsQuery(today, today), retry: false });
    expect(movements.map((m) => m.type)).toEqual(["checkout", "checkin", "checkin"]);
    expect(movements[0]?.turnover).toBe("mesmo_dia");
    const selector = new URL(String(request.mock.calls[0]?.[0])).searchParams;
    expect(selector.get("select")).not.toMatch(/cpf|phone|amount|payment/);
    expect(selector.get("checkin_date")).toBe("lte.2026-12-14");
    const calendar = await client.fetchQuery({ ...operationalCalendarQuery(), retry: false });
    const board = await client.fetchQuery({ ...cleaningBoardQuery(today), retry: false });
    const rows = await client.fetchQuery({ ...opTasksQuery(), retry: false });
    expect(calendar.stays.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(calendar.tasks.filter(taskOpen).map((t) => t.id)).toEqual(["a"]);
    expect(board.open.map((t) => t.id)).toEqual(["a"]);
    expect(board.rows[0]?.status.state).toBe("sujo");
    expect(rows.filter(taskOpen).map((t) => t.id)).toEqual(["a"]);
    expect(rows.filter(taskDone).map((t) => t.id)).toEqual(["c"]);
    expect(rows.filter(taskCancelled).map((t) => t.id)).toEqual(["b"]);
    expect(rows[0]).toMatchObject({
      source: "admin",
      responsibleName: "A, B",
      referenceName: "Supervisão",
      reservationId: "s1",
    });
    expect(rows[0]?.assignments?.map((m) => m.amount)).toEqual([60, 40]);
    expect(request.mock.calls.every(([, opts]) => opts?.method === "GET")).toBe(true);
  });

  it("não inclui uma tarefa cancelada nos serviços realizados ou atrasados", () => {
    const row = { status: "cancelada", dueDate: "2026-12-12" };
    for (const filter of ["concluidas", "abertas", "atrasadas"] as const) {
      expect(matchesTaskFilter(row, filter, today)).toBe(false);
    }
    expect(matchesTaskFilter(row, "canceladas", today)).toBe(true);
    expect(matchesTaskFilter(row, "todas", today)).toBe(true);
    expect(taskLate({ ...row, status: "em_andamento" }, today)).toBe(true);
    expect(taskLate({ ...row, status: "pendente", dueDate: today }, today)).toBe(false);
  });

  it("lê todas as rotinas mesmo quando o servidor reduz a página", async () => {
    request
      .mockResolvedValueOnce(page(tasks.slice(0, 1), 3))
      .mockResolvedValueOnce(page(tasks.slice(1), 3, 1));
    const rows = await new QueryClient().fetchQuery({ ...opTasksQuery(), retry: false });
    expect(rows.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(new URL(String(request.mock.calls[1]?.[0])).searchParams.get("offset")).toBe("1");
  });

  it("preserva o último resultado quando a próxima leitura é incompleta", async () => {
    const client = new QueryClient();
    const query = { ...opTasksQuery(), retry: false };
    const initial = await client.fetchQuery(query);
    request.mockResolvedValueOnce(Response.json([]));
    await expect(client.fetchQuery(query)).rejects.toThrow(/incompleta/);
    expect(client.getQueryData(query.queryKey)).toEqual(initial);
    expect(client.getQueryState(query.queryKey)?.status).toBe("error");
    request.mockResolvedValueOnce(page([]));
    await expect(client.fetchQuery(query)).resolves.toEqual([]);
  });

  it("não interpreta uma data ou situação desconhecida como ausência de eventos", async () => {
    request.mockResolvedValueOnce(page([{ ...task, status: "desconhecida" }]));
    await expect(new QueryClient().fetchQuery({ ...opTasksQuery(), retry: false })).rejects.toThrow(
      /situação/,
    );
    request.mockResolvedValueOnce(page([{ ...stays[0], checkout_date: "2026-11-31" }]));
    await expect(
      new QueryClient().fetchQuery({ ...opMovementsQuery(today, today), retry: false }),
    ).rejects.toThrow(/reservas/);
    expect(webStatus("completed")).toBe("Concluído");
    expect(webStatus("unknown")).toBe("Não informado");
    expect(webStatus(null)).toBe("Não informado");
  });
});
