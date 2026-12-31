import { localISODate } from "../local-date";
import { ownerPortalCode } from "../owner-portal-code";
import { activeCatalog, propertiesWithOwners } from "./inventory.server";
import { connectGuide } from "./guide.server";
import { changes, generations, recordChange, revision, type Db } from "./assignment-store.server";
import { allowed, facts, identity, people, policy, validPeriod } from "./assignment-policy.server";
import type {
  AssignmentCommand,
  AssignmentOwner,
  AssignmentResult,
  AssignmentUnit,
} from "./assignment-contract";

async function admin(db: Db, actor: string) {
  const { data, error } = await db
    .from("admin_profiles")
    .select("id,role,active")
    .eq("id", actor)
    .maybeSingle();
  if (error) throw Error("Perfil indisponível");
  return !!data?.active && data.id === actor && ["admin", "super_admin"].includes(data.role);
}

export async function board(session: Db, db: Db) {
  const today = localISODate();
  const http = connectGuide();
  const [catalog, reverse] = await Promise.all([activeCatalog(http), propertiesWithOwners(http)]);
  const [records, heads, links] = await Promise.all([
    people(session),
    changes(db),
    generations(db),
  ]);
  const ids = catalog.map((p) => p.id);
  const [local, visible] = await Promise.all([facts(db, ids), facts(session, ids)]);
  if (JSON.stringify(local) !== JSON.stringify(visible)) throw Error("Visibilidade parcial");
  const persons = new Map(records.map((o) => [o.id, o]));
  const owners: AssignmentOwner[] = await Promise.all(
    records
      .filter((o) => o.name && !o.official)
      .map(async (person) => {
        const link = links.get(person.id);
        return {
          id: person.id,
          name: person.name,
          code: await ownerPortalCode(person.id),
          revision: await revision("selection", person.version, link?.id, !!link?.current),
          link: link?.current
            ? link.current.calendarOnly
              ? ("calendar" as const)
              : ("existing" as const)
            : ("none" as const),
        };
      }),
  );
  const units = await Promise.all(
    catalog.map(async (property) => {
      const p = await policy(property, local, reverse);
      const head = heads.get(property.id);
      const entry = head?.granted ? head.data : null;
      const current = entry ? links.get(entry.owner)?.current : null;
      const person = entry ? persons.get(entry.owner) : null;
      const eligible =
        entry && person && allowed(p, person) && entry.identity === (await identity(p, person));
      const expired =
        entry &&
        (!current?.calendarOnly ||
          current.generation !== entry.generation ||
          !validPeriod(entry.start, entry.end, today));
      const absent = p.suggestedId && !owners.some((o) => o.id === p.suggestedId);
      const item: AssignmentUnit = {
        ref: p.ref,
        label: p.label,
        code: p.code,
        suggestedId: p.suggestedId,
        revision: await revision("decision", p.version, head?.id, today),
        blocked:
          p.blocked ?? (absent ? "Confira o titular da ficha no cadastro de proprietários." : null),
        assignment: entry
          ? {
              ownerId: entry.owner,
              start: entry.start,
              end: entry.end,
              status: expired ? "expired" : eligible ? "active" : "review",
            }
          : null,
      };
      return {
        item,
        p,
        id: property.id,
        head,
        project: local.projects.find((row) => row.core_property_id === property.id),
      };
    }),
  );
  if (
    !units.length ||
    new Set(units.map((u) => u.item.ref)).size !== units.length ||
    today !== localISODate()
  )
    throw Error("Catálogo incompleto");
  units.sort((a, b) => a.item.label.localeCompare(b.item.label, "pt-BR"));
  owners.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { today, units, owners, links, persons };
}

export async function runAssignment(
  session: Db,
  db: Db,
  actor: string,
  cmd: AssignmentCommand,
): Promise<AssignmentResult> {
  if (!(await admin(session, actor))) return { status: "denied" };
  if (cmd.action === "property") {
    const { propertyPortal } = await import("./property-portal.server");
    const result = await propertyPortal(session, db, cmd);
    return (await admin(session, actor)) ? result : { status: "denied" };
  }
  const state = await board(session, db);
  if (!(await admin(session, actor))) return { status: "denied" };
  if (cmd.action === "list")
    return {
      status: "ready",
      today: state.today,
      items: state.units.map((u) => u.item),
      owners: state.owners,
    };
  const unit = state.units.find((u) => u.item.ref === cmd.ref);
  if (!unit || unit.item.revision !== cmd.revision) return { status: "conflict" };
  const { item, head, id, p } = unit;
  const { ownerId } = cmd;
  if (cmd.action === "remove") {
    if (!cmd.confirmed || item.assignment?.ownerId !== ownerId) return { status: "conflict" };
    const saved = await recordChange(db, id, actor, head, null);
    if (!saved || (await changes(db)).get(id)?.id !== saved.id) return { status: "conflict" };
    return { status: "removed" };
  }
  const person = state.persons.get(ownerId);
  const owner = state.owners.find((o) => o.id === ownerId);
  if (!owner || !person || !allowed(p, person) || owner.link === "existing")
    return { status: "blocked" };
  if (cmd.action === "assign") {
    if (item.assignment || cmd.ownerRevision !== owner.revision) return { status: "conflict" };
    if (!cmd.confirmed || !validPeriod(cmd.start, cmd.end, state.today))
      return { status: "blocked" };
    const saved = await recordChange(db, id, actor, head, {
      owner: ownerId,
      start: cmd.start,
      end: cmd.end,
      identity: await identity(p, person),
      link: state.links.get(ownerId),
    });
    if (!saved) return { status: "conflict" };
    const after = await board(session, db);
    const result = after.units.find((u) => u.id === id);
    const current = after.links.get(ownerId)?.current;
    if (
      !current?.calendarOnly ||
      current.generation !== saved.generation ||
      result?.head?.id !== saved.id ||
      result.item.assignment?.status !== "active" ||
      !(await admin(session, actor))
    )
      return { status: "conflict" };
    return {
      status: "linked",
      code: owner.code,
      secret: current.secret,
      expiresAt: new Date(current.until).toISOString(),
    };
  }
  const current = state.links.get(ownerId)?.current;
  if (
    item.assignment?.status !== "active" ||
    item.assignment.ownerId !== ownerId ||
    !current?.calendarOnly
  )
    return { status: "blocked" };
  return {
    status: "linked",
    code: owner.code,
    secret: current.secret,
    expiresAt: new Date(current.until).toISOString(),
  };
}
