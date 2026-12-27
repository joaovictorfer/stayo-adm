import { z } from "zod";

const property = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1),
  code: z.string().nullable().optional(),
  property_code: z.string().nullable().optional(),
  status: z.enum(["active", "inactive"]),
});
type Local = {
  id: string;
  core_property_id: string | null;
  nickname: string | null;
  unit: string | null;
  condominium_name: string | null;
};
const key = (s: string | null | undefined) =>
  s
    ?.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "") ?? "";

/** UUID is authoritative. A contradictory label vetoes a link, never creates one. */
export function payoutLinkMatches(p: Local, source: unknown) {
  const parsed = property.safeParse(source);
  if (!parsed.success || parsed.data.id !== p.core_property_id || parsed.data.status !== "active")
    return false;
  const remote = parsed.data;
  const name = key(remote.name);
  const local = key(p.nickname) || key([p.condominium_name, p.unit].filter(Boolean).join(" "));
  const code = key(remote.code ?? remote.property_code);
  const suffix = remote.code?.match(/-([A-Z]?\d{2,4})$/i)?.[1]?.toUpperCase();
  const nameUnit = remote.name
    .trim()
    .match(/(?:^|\s)([A-Z]?\d{2,4}|\d{2,4}[A-Z])$/i)?.[1]
    ?.toUpperCase();
  if (
    suffix &&
    nameUnit &&
    suffix !== nameUnit &&
    suffix !== nameUnit.slice(-1) + nameUnit.slice(0, -1)
  )
    return false;
  if (suffix && /\d/.test(local) && !local.endsWith(suffix) && !local.endsWith(nameUnit ?? suffix))
    return false;
  return (
    !!local &&
    (local === name ||
      local === code ||
      (!!p.unit && local === name + key(p.unit) && code.endsWith(key(p.unit))) ||
      (!!code &&
        local === name.slice(0, -key(p.unit).length) + code &&
        name.endsWith(key(p.unit)) &&
        !!key(p.unit)))
  );
}

export function reconcilePayoutCatalog<T extends Local & { code: string }>(
  projects: T[],
  raw: unknown[],
) {
  const sources = property.array().parse(raw);
  const active = sources.filter((p) => p.status === "active");
  const ready: T[] = [];
  const review: { label: string; reason: string; id: string | null }[] = [];
  for (const remote of active) {
    const matches = projects.filter((p) => p.core_property_id === remote.id);
    const local = matches[0];
    if (!local || matches.length !== 1 || !payoutLinkMatches(local, remote)) {
      review.push({
        label: remote.name,
        id: local?.id ?? null,
        reason: local
          ? "Vínculo divergente na ficha " + local.code + ". Confira antes de importar."
          : "Sem vínculo no Admin.",
      });
    } else ready.push(local);
  }
  for (const p of projects) {
    if (p.core_property_id && !sources.some((remote) => remote.id === p.core_property_id))
      review.push({ label: p.code, id: p.id, reason: "Imóvel vinculado ausente na Central." });
  }
  return { ready, review, activeCount: active.length };
}
