import { queryOptions } from "@tanstack/react-query";

import { supabase } from "../../integrations/supabase/client";
import { addDaysISO, localISODate, parseCalendarDate } from "../local-date";
import { cleaningStatus, isOpenCleaning, type CleaningStatus } from "../op-cleaning";
import { validateTeam } from "../op-execution-rules";
import { teamDraftKey, type TeamDraftMember } from "../op-save-state";
import { readPortfolioPages } from "./portfolio-pages";
import { inactiveStayFilter, inactiveStayJoin, keepRoutine } from "./op-reservation-filter";
import { propertyLabel } from "../property-label";

const projection =
  "id, implementation_id, due_date, status, amount, updated_at, responsible_name, payout_reservation_id, op_task_team(staff_id, share, is_lead, op_staff(name))";
const routineProjection = `${projection}, ${inactiveStayJoin}` as const;

type RoutineRecord = {
  id: string;
  implementation_id: string | null;
  due_date: string;
  status: string;
  amount: number | null;
  updated_at: string;
  responsible_name: string | null;
  payout_reservation_id: string | null;
  op_task_team: (TeamDraftMember & { op_staff: { name: string } | null })[];
};

function toRoutine(task: RoutineRecord) {
  if (!task.implementation_id || !Array.isArray(task.op_task_team)) {
    throw new Error("Não foi possível conferir a equipe da limpeza.");
  }
  const team = task.op_task_team.map(({ staff_id, share, is_lead, op_staff }) => ({
    staff_id,
    share: Number(share),
    is_lead,
    name: op_staff?.name ?? "Profissional sem nome",
  }));
  const lead = team.find((m) => m.is_lead) ?? team[0];
  return {
    id: task.id,
    implementationId: task.implementation_id,
    dueDate: task.due_date,
    status: task.status,
    updatedAt: task.updated_at,
    amount: task.amount == null ? null : Number(task.amount),
    staffId: lead?.staff_id ?? null,
    staffName: team.length ? team.map((m) => m.name).join(", ") : task.responsible_name,
    team,
    fromReservation: !!task.payout_reservation_id,
  };
}

export type CleaningRoutine = ReturnType<typeof toRoutine>;
export type CleaningRow = {
  id: string;
  code: string;
  property: string;
  status: CleaningStatus;
  next: CleaningRoutine | null;
};

/** Painel de limpeza: imóveis em operação, reservas importadas e limpezas do Admin. */
export const cleaningBoardQuery = (today: string) =>
  queryOptions({
    queryKey: ["op-cleaning", today],
    queryFn: async () => {
      const [props, res, tasks] = await Promise.all([
        readPortfolioPages((from, to) =>
          supabase
            .from("implementation_projects")
            .select("id, code, nickname, condominium_name, unit", { count: "exact" })
            .eq("operational_status", "operacao")
            .order("code")
            .order("id")
            .range(from, to),
        ),
        readPortfolioPages((from, to) =>
          supabase
            .from("payout_reservations")
            .select("id, implementation_id, checkin_date, checkout_date", { count: "exact" })
            .not("missing_amounts", "cs", inactiveStayFilter)
            .gte("checkout_date", addDaysISO(today, -180))
            .order("id")
            .range(from, to),
        ),
        readPortfolioPages((from, to) =>
          supabase
            .from("op_tasks")
            .select(routineProjection, { count: "exact" })
            .filter("inactive.missing_amounts", "cs", inactiveStayFilter)
            .eq("kind", "limpeza")
            .gte("due_date", addDaysISO(today, -180))
            .order("due_date")
            .order("created_at")
            .order("id")
            .range(from, to),
        ),
      ]);
      const names = new Map(props.map((p) => [p.id, propertyLabel(p)]));
      const routines = tasks.filter((t) => t.implementation_id && keepRoutine(t)).map(toRoutine);
      const rows: CleaningRow[] = props.map((p) => {
        const mine = routines.filter((r) => r.implementationId === p.id);
        const reservations = res
          .filter((r) => r.implementation_id === p.id && r.checkin_date && r.checkout_date)
          .map((r) => ({ checkin: r.checkin_date!, checkout: r.checkout_date! }));
        return {
          id: p.id,
          code: p.code,
          property: names.get(p.id)!,
          status: cleaningStatus(reservations, mine, today),
          next: mine.find(isOpenCleaning) ?? null,
        };
      });
      const open = routines.flatMap((r) => {
        const property = names.get(r.implementationId);
        return isOpenCleaning(r) && property ? [{ ...r, property }] : [];
      });
      return { rows, open };
    },
  });

const fail = (e: { code?: string; message?: string } | null) => {
  if (!e) return;
  if (e.code === "42501") throw new Error("Seu perfil não pode alterar a limpeza.");
  if (e.message?.includes("checklist_incompleto"))
    throw new Error("Esta limpeza tem checklist em aberto. Conclua pela tarefa.");
  throw new Error(
    "Não foi possível salvar a limpeza. Atualize o painel antes de tentar novamente.",
  );
};

const conflict = "A rotina ou a equipe mudou. Atualize o painel e confira a limpeza.";

// A edição da equipe não altera updated_at de op_tasks. Compare o rateio lido no diálogo também.
async function checkRoutine(task: CleaningRoutine) {
  if (!isOpenCleaning(task)) throw new Error(conflict);
  const { data, error } = await supabase
    .from("op_tasks")
    .select(routineProjection)
    .filter("inactive.missing_amounts", "cs", inactiveStayFilter)
    .eq("id", task.id)
    .eq("implementation_id", task.implementationId)
    .eq("kind", "limpeza")
    .eq("updated_at", task.updatedAt)
    .eq("status", task.status)
    .eq("due_date", task.dueDate)
    .maybeSingle();
  fail(error);
  if (!data || !keepRoutine(data)) throw new Error(conflict);
  const current = toRoutine(data);
  if (teamDraftKey(task.team) !== teamDraftKey(current.team)) throw new Error(conflict);
  return current;
}

/** Conclui somente a rotina apresentada. Nunca recria a equipe nem muda a data agendada. */
export async function markClean(task: CleaningRoutine, amount: number) {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Informe um valor válido.");
  if (!parseCalendarDate(task.dueDate) || task.dueDate > localISODate()) {
    throw new Error("Esta limpeza está agendada para outra data.");
  }
  const current = await checkRoutine(task);
  if (!current.team.length) throw new Error("Vincule o profissional antes de concluir.");
  const problem = validateTeam(current.team);
  if (problem) throw new Error(problem);
  const { data, error } = await supabase
    .from("op_tasks")
    .update({ status: "concluida", amount })
    .eq("id", task.id)
    .eq("implementation_id", task.implementationId)
    .eq("kind", "limpeza")
    .eq("updated_at", task.updatedAt)
    .eq("status", task.status)
    .eq("due_date", task.dueDate)
    .select("id")
    .maybeSingle();
  fail(error);
  if (data?.id !== task.id) throw new Error(conflict);
}

/** Criar a pendência não registra custo. Uma nova tentativa usa o mesmo ID do diálogo. */
export async function markDirty(implementationId: string, date: string, id = crypto.randomUUID()) {
  if (!parseCalendarDate(date) || date > localISODate())
    throw new Error("Informe a data da limpeza.");
  const { data, error } = await supabase
    .from("op_tasks")
    .insert({
      id,
      title: "Limpeza solicitada",
      kind: "limpeza",
      implementation_id: implementationId,
      due_date: date,
      priority: "alta",
      status: "pendente",
    })
    .select(projection)
    .single();
  fail(error);
  if (!data) throw new Error(conflict);
  return toRoutine(data);
}

/** Primeiro vínculo, sem substituir um rateio existente. A alteração de equipe fica na própria rotina. */
export async function assignRoutine(task: CleaningRoutine, staffId: string) {
  if (!staffId) throw new Error("Informe quem limpou.");
  const current = await checkRoutine(task);
  if (current.team.length) throw new Error("Edite a equipe na própria rotina.");
  const { data, error } = await supabase
    .from("op_task_team")
    .insert({ task_id: task.id, staff_id: staffId, share: 100, is_lead: true })
    .select("staff_id, share, is_lead, op_staff(name)")
    .single();
  fail(error);
  if (!data || data.staff_id !== staffId) throw new Error(conflict);
  const member = {
    staff_id: staffId,
    share: Number(data.share),
    is_lead: data.is_lead,
    name: data.op_staff?.name ?? "Profissional sem nome",
  };
  return { ...current, staffId, staffName: member.name, team: [member] };
}
