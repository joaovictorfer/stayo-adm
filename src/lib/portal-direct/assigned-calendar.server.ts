import { localISODate } from "../local-date";
import { mapSyncPool } from "../stayo-central/sync-support";
import { changes, revision, type Db } from "./assignment-store.server";
import { allowed, facts, identity, people, policy, validPeriod } from "./assignment-policy.server";
import { propertiesWithOwners } from "./inventory.server";
import { connectGuide, officialProperty, reservations } from "./guide.server";
import { projectGuideNights } from "./guide-nights";
import type { Link } from "./link.server";

// Somente carteiras explicitamente autorizadas por uma decisão administrativa.
// Não há fallback de uma autorização do Guia negada para este fluxo.
async function scope(db: Db, link: Link) {
  if (!link.calendarOnly) throw Error("Escopo inválido");
  const today = localISODate();
  const [history, records] = await Promise.all([changes(db), people(db, link.ownerId)]);
  const person = records[0];
  if (!person || records.length !== 1 || person.id !== link.ownerId)
    throw Error("Cadastro indisponível");
  const mine = [...history]
    .filter(
      ([, h]) =>
        h.granted &&
        h.data.owner === person.id &&
        h.data.generation === link.generation &&
        validPeriod(h.data.start, h.data.end, today),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  if (!mine.length) return { targets: [], reviewing: false, today };
  const http = connectGuide();
  const [official, reverse] = await Promise.all([
    mapSyncPool(mine, async ([id]) => officialProperty(http, id)),
    propertiesWithOwners(http),
  ]);
  // Uma retirada no Admin pode ocorrer enquanto o Guia responde.
  const [local, heads, updated] = await Promise.all([
    facts(
      db,
      mine.map(([id]) => id),
    ),
    changes(db),
    people(db, link.ownerId),
  ]);
  if (updated.length !== 1 || person.version !== updated[0]?.version)
    throw Error("Cadastro alterado");
  const checked = await Promise.all(
    mine.map(async ([id, h], i) => {
      const property = official[i]!;
      if (heads.get(id)?.id !== h.id || property.id !== id) throw Error("Carteira alterada");
      const p = await policy(property, local, reverse);
      if (!allowed(p, person) || (await identity(p, person)) !== h.data.identity) return null;
      const ref = await revision("reference", link.generation, h.id, person.id, id);
      return { id, ref, label: p.label, start: h.data.start, end: h.data.end };
    }),
  );
  const targets = checked.filter((t) => t !== null);
  if (localISODate() !== today) throw Error("Atualize a carteira");
  return { targets, reviewing: targets.length !== mine.length, today };
}

export async function assignedPortfolio(db: Db, link: Link) {
  const { targets, reviewing } = await scope(db, link);
  return { properties: targets.map(({ ref, label }) => ({ ref, label })), reviewing, reports: [] };
}

export async function assignedCalendar(db: Db, link: Link, from: string, until: string) {
  const before = await scope(db, link);
  const http = connectGuide();
  const result = await mapSyncPool(before.targets, async ({ ref, id, start, end }) => {
    try {
      const rows = await reservations(http, id);
      return {
        ref,
        guideStatus: "ready" as const,
        nights: projectGuideNights(rows, id, from, until, before.today, { start, end }),
      };
    } catch {
      return { ref, guideStatus: "unavailable" as const, nights: {} };
    }
  });
  if (JSON.stringify(before) !== JSON.stringify(await scope(db, link)))
    throw Error("Carteira alterada");
  return result;
}
