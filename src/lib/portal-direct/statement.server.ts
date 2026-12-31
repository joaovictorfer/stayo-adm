import { localISODate } from "../local-date";
import { board } from "./assignment.server";
import { changes, revision, type Db } from "./assignment-store.server";
import { validCpf } from "./portfolio.server";
import { inspect, latest } from "./link.server";
import { appendDecision, journal, validDates } from "./statement-store.server";
import { guideEstimates } from "./statement-guide.server";
import { suggestions } from "./statement-suggestions.server";
import { statementCommand, type StatementCommand, type StatementState } from "./statement-contract";

async function manager(session: Db, actor: string) {
  const { error, data } = await session
    .from("admin_profiles")
    .select("id,role,active")
    .eq("id", actor)
    .maybeSingle();
  return !error && data?.active && data.id === actor && data.role === "super_admin";
}

export async function runStatement(
  session: Db,
  db: Db,
  actor: string,
  input: StatementCommand,
): Promise<StatementState> {
  const cmd = statementCommand.parse(input);
  const { month } = cmd;
  if (!(await manager(session, actor))) return { status: "denied" };
  const state = await board(session, db);
  const unit = state.units.find((u) => u.item.ref === cmd.propertyId);
  if (!unit || unit.item.revision !== cmd.revision) return { status: "conflict" };
  const { item, head, id, project } = unit;
  if (
    !head?.granted ||
    item.assignment?.status !== "active" ||
    !project ||
    project.status !== "ativo" ||
    !project.owner_id ||
    project.owner_id !== head.data.owner ||
    item.blocked
  )
    return { status: "denied" };
  const { owner, generation, start, end } = head.data;
  if (month < start.slice(0, 7) || (end && month > end.slice(0, 7))) return { status: "denied" };
  const scope = {
    grant: head.id,
    ref: await revision("reference", generation, head.id, owner, id),
    label: item.label,
    start,
    end,
  };
  async function verify() {
    const [people, link, heads, allowed, local] = await Promise.all([
      db
        .from("owner_records")
        .select("id,document,lifecycle_status,updated_at")
        .eq("id", owner)
        .maybeSingle(),
      latest(db, owner),
      changes(db, id),
      manager(session, actor),
      db
        .from("implementation_projects")
        .select("id,owner_id,updated_at")
        .eq("core_property_id", id)
        .maybeSingle(),
    ]);
    const live = await inspect(link, owner);
    if (
      !allowed ||
      people.error ||
      people.data?.id !== owner ||
      people.data.lifecycle_status !== "ativo" ||
      people.data.updated_at !== state.persons.get(owner)?.updatedAt ||
      local.error ||
      local.data?.id !== project?.id ||
      local.data?.owner_id !== owner ||
      local.data.updated_at !== project?.updated_at ||
      !live?.calendarOnly ||
      live.generation !== generation ||
      heads.get(id)?.id !== scope.grant ||
      localISODate() !== state.today
    )
      return null;
    return { cpf: validCpf(people.data.document) };
  }
  let current = await journal(db, scope, month);
  if (current.author && current.author !== actor) return { status: "denied" };
  const canRelease = () =>
    !current.published &&
    current.author === actor &&
    current.items.length > 0 &&
    current.items.every((i) => i.kind !== "pending") &&
    current.approved.length === current.items.length &&
    validDates(current.items, month, scope, state.today);
  if (cmd.action !== "load") {
    if (current.version !== cmd.version) return { status: "conflict" };
    if (cmd.action === "save") {
      if (!validDates(cmd.items, month, scope, state.today)) return { status: "denied" };
    } else if (cmd.action === "approve") {
      if (
        current.published ||
        current.author !== actor ||
        current.approved.includes(cmd.itemId) ||
        !current.items.some((i) => i.id === cmd.itemId && i.kind !== "pending")
      )
        return { status: "conflict" };
    } else if (!canRelease()) return { status: "denied" };
    const gate = await verify();
    if (!gate || (cmd.action === "release" && !gate.cpf)) return { status: "denied" };
    if (!(await appendDecision(db, scope, actor, current.step + 1, cmd)))
      return { status: "conflict" };
    const next = await journal(db, scope, month);
    if (next.step !== current.step + 1) return { status: "conflict" };
    current = next;
  }
  const { items, warnings, suppressGuide } = current.step
    ? { items: current.items, warnings: [] as string[], suppressGuide: true }
    : await suggestions(session, project.id, month, start, end, id);
  // Nunca misturar a projeção do Guia com o fechamento local ou um rascunho salvo.
  if (!current.step && !items.length && !suppressGuide) {
    const estimates = await guideEstimates(id, month, start, end);
    items.push(...estimates.items);
    warnings.push(...estimates.warnings);
  }
  const gate = await verify();
  if (!gate) return { status: "denied" };
  if (!gate.cpf) warnings.push("Confira o CPF do titular antes de liberar o demonstrativo.");
  if (!current.published)
    warnings.push(
      "Confira o mês no Guia e os recebimentos no extrato. O calendário pode ter reservas ausentes no financeiro.",
    );
  return {
    status: "ready",
    version: current.version,
    items,
    approved: current.approved,
    warnings,
    saved: current.step > 0,
    published: current.published,
    hasPrevious: !!current.released,
    canRelease: gate.cpf && canRelease(),
  };
}
