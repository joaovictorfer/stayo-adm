import { localISODate } from "../local-date";
import { ownerPortalCode } from "../owner-portal-code";
import type { AssignmentCommand, AssignmentResult } from "./assignment-contract";
import { changes, type Db } from "./assignment-store.server";
import { allowed, facts, identity, people, policy, validPeriod } from "./assignment-policy.server";
import { isWithheld } from "./guide-scope";
import { confirmsGuideTarget, connectGuide, officialProperty } from "./guide.server";
import { propertiesWithOwners } from "./inventory.server";
import { inspect, latest } from "./link.server";
import { calendarScope } from "./portfolio.server";

type Target = Extract<AssignmentCommand, { action: "property" }>;

// A rota só indica a ficha que o administrador está vendo. Não aceita titular,
// código de acesso ou revisão enviados pelo navegador. Não emite links.
export async function propertyPortal(session: Db, db: Db, cmd: Target): Promise<AssignmentResult> {
  const today = localISODate();
  const propertyId = cmd.expectedPropertyId;
  async function read() {
    const [visible, local, history] = await Promise.all([
      facts(session, [propertyId]),
      facts(db, [propertyId]),
      changes(db, propertyId),
    ]);
    const row = local.projects[0];
    if (
      !row ||
      local.projects.length !== 1 ||
      row.id !== cmd.implementationId ||
      row.core_property_id !== propertyId ||
      isWithheld(row) ||
      JSON.stringify(visible) !== JSON.stringify(local)
    )
      return null;
    const head = history.get(propertyId);
    const decision = head?.granted ? head.data : null;
    const ownerId = decision?.owner ?? row.owner_id;
    if (!ownerId) return { local, head, decision, ownerId, person: null, link: null };
    const [records, visibleOwners, last] = await Promise.all([
      people(db, ownerId),
      people(session, ownerId),
      latest(db, ownerId),
    ]);
    const person = records[0];
    if (
      !person ||
      records.length !== 1 ||
      person.id !== ownerId ||
      JSON.stringify(records) !== JSON.stringify(visibleOwners)
    )
      return null;
    return { local, head, decision, ownerId, person, link: await inspect(last, ownerId) };
  }

  const before = await read();
  if (!before) return { status: "blocked" };
  const { local, decision, ownerId, person, link, head } = before;
  const row = local.projects[0]!;
  if (
    decision &&
    (!link?.calendarOnly ||
      decision.generation !== link.generation ||
      !validPeriod(decision.start, decision.end, today))
  )
    return { status: "blocked" };

  if (!decision && link && !link.calendarOnly && ownerId && person?.official && !head) {
    // Contrato anterior. Requer titularidade bilateral no Guia e escopo local
    // vigente, inclusive se uma outra unidade desse proprietário estiver ativa.
    const target = async () =>
      (await calendarScope(db, ownerId, link.generation)).targets.find(
        (item) => item.propertyId === propertyId,
      );
    const initial = await target();
    if (
      !initial ||
      initial.subject !== row.core_owner_id ||
      !(await confirmsGuideTarget(initial)) ||
      (await target())?.revision !== initial.revision
    )
      return { status: "blocked" };
  } else {
    const http = connectGuide();
    const [unit, reverse] = await Promise.all([
      officialProperty(http, propertyId),
      propertiesWithOwners(http),
    ]);
    const rule = await policy(unit, local, reverse);
    if (rule.blocked || (person && !allowed(rule, person))) return { status: "blocked" };
    if (!decision) return { status: "pending", ref: rule.ref };
    if (!person || decision.identity !== (await identity(rule, person)))
      return { status: "blocked" };
  }
  if (
    !ownerId ||
    !link ||
    JSON.stringify(before) !== JSON.stringify(await read()) ||
    today !== localISODate() ||
    link.until <= Date.now()
  )
    return { status: "conflict" };
  return {
    status: "linked",
    code: await ownerPortalCode(ownerId),
    secret: link.secret,
    expiresAt: new Date(link.until).toISOString(),
  };
}
