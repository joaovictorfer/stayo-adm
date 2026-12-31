type Text = string | null | undefined;
type Local = { nickname?: Text; unit?: Text; tower?: Text; condominium_name?: Text };
type Remote = { name?: Text; code?: Text; property_code?: Text };

const words = (value: Text) =>
  (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();

// IMV is a sequential identifier, not an apartment or a tower.
export function commercialCodes(source: Remote) {
  return [source.code, source.property_code].filter(
    (code): code is string => !!code?.trim() && !/^IMV\s*\d+$/.test(words(code)),
  );
}

function unit(value: Text) {
  const label = words(value);
  if (/^(?:IMP|IMV)\s*\d+$/.test(label)) return null;
  const parts = label.match(/(?:^| )([A-Z]?)\s*(\d{1,4})([A-Z]?)$/);
  if (!parts) return null;
  return { number: Number(parts[2]), tower: parts[1] || parts[3] };
}

const building = (value: Text) =>
  words(value)
    .replace(/^(?:(?:RESIDENCIAL|CONDOMINIO|EDIFICIO|RESIDENCE) )+/, "")
    .replace(/(?:^| )(?:[A-Z]{2,4} )?[A-Z]?\d{1,4}[A-Z]?$/, "")
    .trim();

/** An explicit contradiction vetoes a link. A matching label never grants access. */
export function hasPropertyConflict(local: Local, remote: Remote) {
  const codes = commercialCodes(remote);
  const tower = words(local.tower).match(/^(?:(?:TORRE|BLOCO) )?([A-Z])(?: |$)/)?.[1];
  const units = [local.unit, local.nickname, remote.name, ...codes].map(unit);
  const numbers = new Set(units.map((u) => u?.number).filter((n) => n != null));
  const towers = new Set([tower, ...units.map((u) => u?.tower)].filter(Boolean));
  if (numbers.size > 1 || towers.size > 1) return true;

  // Compare explicit commercial references, including a code embedded in a nickname.
  const prefixes = [local.nickname, remote.name, ...codes]
    .map((v) => words(v).match(/(?:^| )([A-Z]{2}) [A-Z]?\d{1,4}[A-Z]?$/)?.[1])
    .filter(Boolean);
  if (new Set(prefixes).size > 1) return true;
  const name = building(remote.name);
  const condo = building(local.condominium_name);
  const nickname = building(local.nickname);
  // A geographic name may differ from the registered building name.
  // Compare the building only when it also identifies the unit's nickname.
  if (!name || !unit(remote.name)) return false;
  if (!unit(local.nickname)) {
    return !!unit(local.unit) && !!condo && !name.includes(condo) && !condo.includes(name);
  }
  if (!nickname || nickname === name || name.includes(nickname) || nickname.includes(name))
    return false;
  return !condo || condo === nickname || (name !== condo && nickname.includes(condo));
}
