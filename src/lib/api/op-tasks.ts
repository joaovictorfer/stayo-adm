import { queryOptions } from "@tanstack/react-query";

import { supabase } from "../../integrations/supabase/client";
import { readPortfolioPages } from "./portfolio-pages";
import { inactiveStayFilter, inactiveStayJoin, keepRoutine } from "./op-reservation-filter";
import { splitAmount } from "../op-costs";
import { propertyLabel } from "../property-label";
import { parseCalendarDate } from "../local-date";
import { taskOpen, taskDone, taskCancelled } from "../op-task-state";
import type { OperationTask } from "../../types/core";

/** Rotinas operacionais do Admin. Nenhuma cópia de demonstração participa das consultas. */
export type OpTaskKind = "limpeza" | "vistoria" | "manutencao" | "checkin" | "checkout" | "outro";
export type OpTaskStatus = "pendente" | "em_andamento" | "concluida" | "cancelada";
export type OpTaskPriority = "baixa" | "media" | "alta";

export interface OpTaskInput {
  title: string;
  kind: OpTaskKind;
  implementationId: string | null;
  dueDate: string;
  scheduledTime: string | null;
  priority: OpTaskPriority;
  status: OpTaskStatus;
  amount: number | null;
  responsibleName: string | null;
  guidance: string | null;
}

export type BoardTask = OperationTask & {
  source: "admin" | "core";
  guidance?: string | null;
  responsibleName?: string | null;
  /** Valor do formulário, independente dos nomes da equipe exibidos no quadro. */
  referenceName?: string | null;
  implementationId?: string | null;
  completedAt?: string | null;
};

export const opKindLabel: Record<OpTaskKind, string> = {
  limpeza: "Limpeza",
  vistoria: "Vistoria",
  manutencao: "Manutenção",
  checkin: "Check-in",
  checkout: "Check-out",
  outro: "Outro",
};
export const opStatusLabel: Record<OpTaskStatus, string> = {
  pendente: "Pendente",
  em_andamento: "Em andamento",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

/** Valida entrada antes de gravar; retorna mensagem em pt-BR ou null. */
export function validateOpTask(input: OpTaskInput): string | null {
  if (!input.title.trim()) return "Informe o título da tarefa.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) return "Informe a data.";
  if (input.scheduledTime && !/^\d{2}:\d{2}$/.test(input.scheduledTime)) return "Horário inválido.";
  if (input.amount != null && (!Number.isFinite(input.amount) || input.amount < 0))
    return "Valor inválido.";
  return null;
}

async function listOpTasks(): Promise<BoardTask[]> {
  const data = await readPortfolioPages((from, to) =>
    supabase
      .from("op_tasks")
      .select(
        `id, title, kind, implementation_id, payout_reservation_id, due_date, scheduled_time, responsible_name, status, priority, amount, guidance, completed_at, created_at, updated_at, implementation_projects(code, nickname, condominium_name, unit), op_task_team(staff_id,share,is_lead,op_staff(name)), ${inactiveStayJoin}`,
        { count: "exact" },
      )
      .filter("inactive.missing_amounts", "cs", inactiveStayFilter)
      .order("due_date")
      .order("scheduled_time")
      .order("id")
      .range(from, to),
  );
  return data.filter(keepRoutine).map((r) => {
    if (!parseCalendarDate(r.due_date) || !(taskOpen(r) || taskDone(r) || taskCancelled(r))) {
      throw new Error("Não foi possível conferir as datas ou a situação das tarefas.");
    }
    const team = r.op_task_team ?? [];
    const amount = r.amount == null ? null : Number(r.amount);
    const parts =
      amount == null
        ? []
        : splitAmount(
            amount,
            team.map((member) => Number(member.share)),
          );
    return {
      id: r.id,
      source: "admin",
      title: r.title,
      kind: r.kind,
      propertyId: r.implementation_id,
      implementationId: r.implementation_id,
      propertyName: r.implementation_projects ? propertyLabel(r.implementation_projects) : null,
      reservationId: r.payout_reservation_id,
      reservationCode: null,
      dueDate: r.due_date,
      scheduledTime: r.scheduled_time ? r.scheduled_time.slice(0, 5) : null,
      responsibleUserId: null,
      referenceName: r.responsible_name,
      responsibleName:
        team.map((m) => m.op_staff?.name ?? "Profissional vinculado").join(", ") ||
        r.responsible_name,
      status: r.status,
      priority: r.priority,
      totalAmount: amount,
      assignments: team.map((m, i) => ({
        providerId: m.staff_id,
        providerName: m.op_staff?.name ?? null,
        lead: m.is_lead,
        share: Number(m.share),
        amount: parts[i] ?? null,
      })),
      guidance: r.guidance,
      completedAt: r.completed_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export const opTasksQuery = () =>
  queryOptions({ queryKey: ["op-tasks"], queryFn: listOpTasks, retry: 1 });

export const opPropertiesQuery = () =>
  queryOptions({
    queryKey: ["op-tasks", "properties"],
    retry: 1,
    queryFn: async () => {
      const data = await readPortfolioPages((from, to) =>
        supabase
          .from("implementation_projects")
          .select("id, code, nickname, condominium_name, unit", { count: "exact" })
          .order("code")
          .order("id")
          .range(from, to),
      );
      return data.map((p) => ({ id: p.id, label: `${propertyLabel(p)} · ${p.code}` }));
    },
  });

export async function saveOpTask(input: OpTaskInput, id?: string) {
  const problem = validateOpTask(input);
  if (problem) throw new Error(problem);
  const row = {
    title: input.title.trim(),
    kind: input.kind,
    implementation_id: input.implementationId,
    due_date: input.dueDate,
    scheduled_time: input.scheduledTime || null,
    priority: input.priority,
    status: input.status,
    amount: input.amount,
    responsible_name: input.responsibleName?.trim() || null,
    guidance: input.guidance?.trim() || null,
  };
  // Na edição, a situação muda só pela execução (Iniciar/Concluir), evitando sobrescrever o andamento.
  const { status: _status, ...editRow } = row;
  const q = id
    ? supabase.from("op_tasks").update(editRow).eq("id", id)
    : supabase.from("op_tasks").insert(row);
  const { error } = await q;
  if (error)
    throw new Error(
      error.code === "42501"
        ? "Seu perfil não pode alterar tarefas."
        : "Não foi possível salvar a tarefa.",
    );
}

export async function setOpTaskStatus(id: string, status: OpTaskStatus) {
  const { error } = await supabase.from("op_tasks").update({ status }).eq("id", id);
  if (error) throw new Error("Não foi possível atualizar a situação.");
}

export async function deleteOpTask(id: string) {
  const { error } = await supabase.from("op_tasks").delete().eq("id", id);
  if (error) throw new Error("Não foi possível excluir a tarefa.");
}
