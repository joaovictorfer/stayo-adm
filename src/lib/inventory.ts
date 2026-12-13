export type InventoryStatus = "pendente" | "comprado" | "entregue" | "instalado" | "nao_aplicavel";
export type InventoryPriority = "baixa" | "media" | "alta";
export type InventoryFilter = "todos" | "faltando" | "resolvidos" | "bloqueadores";

export interface InventoryItem {
  id: string;
  module: string;
  name: string;
  room: string | null;
  size: string | null;
  required_qty: number;
  existing_qty: number;
  status: InventoryStatus;
  priority: InventoryPriority;
  responsible: string | null;
  blocks_readiness: boolean;
  notes: string | null;
}

export const inventoryKey = (name: string, room: string | null | undefined) =>
  [name, room || "Geral"]
    .map((value) =>
      value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " "),
    )
    .join("|");

export type SupplyPresetFilter = "comprar" | "sem_responsavel" | "instalacao" | "resolvidos";
export type InventoryBalance = Pick<
  InventoryItem,
  "module" | "required_qty" | "existing_qty" | "status" | "blocks_readiness"
>;

export function deriveInventoryState<T extends InventoryBalance>(item: T) {
  const origin = item.module === "faltante" ? ("manual" as const) : ("inventory" as const);
  const dismissed = item.status === "nao_aplicavel";
  const quantityMissing = Math.max(0, item.required_qty - item.existing_qty);
  const resolved =
    origin === "manual"
      ? item.status === "instalado" || dismissed
      : quantityMissing === 0 || dismissed;
  return {
    item,
    origin,
    missingQty: resolved ? 0 : origin === "manual" ? Math.max(1, quantityMissing) : quantityMissing,
    resolved,
    blocker: !resolved && item.blocks_readiness,
  };
}

/** As contagens e os filtros da ficha sempre consideram o mesmo registro, pelo ID. */
export function matchesSupplyFilter(
  item: InventoryBalance & Pick<InventoryItem, "responsible">,
  filter: SupplyPresetFilter,
) {
  const { resolved, origin } = deriveInventoryState(item);
  if (filter === "resolvidos") {
    // O estoque completo não é uma pendência que se possa reabrir por status.
    return resolved && (origin === "manual" || item.existing_qty < item.required_qty);
  }
  if (resolved) return false;
  if (filter === "sem_responsavel") return !item.responsible?.trim();
  // Enxoval registrado como instalado, mas ainda incompleto, continua exigindo compra.
  if (filter === "comprar") return item.status === "pendente" || item.status === "instalado";
  return item.status === "comprado" || item.status === "entregue";
}

/** Atalhos nunca excluem nem reabrem um item existente, mesmo que tenha sido dispensado. */
export function supplyShortcut(
  items: Pick<InventoryItem, "name" | "room">[],
  preset: { name: string; room: string },
) {
  const key = inventoryKey(preset.name, preset.room);
  const found = items.some((item) => inventoryKey(item.name, item.room) === key);
  return { key, action: found ? ("consultar" as const) : ("adicionar" as const) };
}

export function filterInventory(items: InventoryItem[], filter: InventoryFilter) {
  const states = items.map(deriveInventoryState);
  if (filter === "faltando") return states.filter((state) => !state.resolved);
  if (filter === "resolvidos") return states.filter((state) => state.resolved);
  if (filter === "bloqueadores") return states.filter((state) => state.blocker);
  return states;
}

export function hasOpenInventoryDuplicate(
  items: InventoryItem[],
  name: string,
  room: string | null | undefined,
  exceptId?: string,
) {
  const key = inventoryKey(name, room);
  return items.some(
    (item) =>
      item.id !== exceptId &&
      inventoryKey(item.name, item.room) === key &&
      !deriveInventoryState(item).resolved,
  );
}
