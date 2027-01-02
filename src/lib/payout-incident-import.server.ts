import type { z } from "zod";
import { readPortfolioPages } from "./api/portfolio-pages";
import { reconcilePayoutCatalog } from "./payout-catalog";
import {
  buildIncident,
  incidentMatches,
  type IncidentInput,
  type incidentBatchSchema,
} from "./payout-incidents";
import { saveSchema, type ClosingInput } from "./payout-month-document";
import { readMonthDocument, saveMonthDocument } from "./payout-month-document.server";
import { gate, listAll } from "./stayo-central/sync.server";
import { mapSyncPool } from "./stayo-central/sync-support";

type Db = Parameters<typeof readMonthDocument>[0];
type Batch = z.infer<typeof incidentBatchSchema>;
type Selection = Pick<ClosingInput, "implementationId" | "month">;
type Expected = Selection & Pick<ClosingInput, "revision" | "basis">;
export type IncidentImportResult = Expected & {
  property: string;
  codes: string[];
  status: "ready" | "saved" | "exists" | "blocked" | "error";
  message: string;
};
type Plan = { result: IncidentImportResult; draft?: ClosingInput };
const key = ({ implementationId, month }: Selection) => implementationId + "/" + month;

// Mesmo controle de função financeira e de vínculo usado na lista de Repasses.
async function linkedProperties(db: Db) {
  const http = await gate({ supabase: db });
  const [projects, remote] = await Promise.all([
    readPortfolioPages((from, to) =>
      db
        .from("implementation_projects")
        .select("id,code,nickname,condominium_name,unit,tower,status,core_property_id", {
          count: "exact",
        })
        .not("core_property_id", "is", null)
        .order("id")
        .range(from, to),
    ),
    listAll(http, "properties"),
  ]);
  return new Map(
    reconcilePayoutCatalog(projects, remote)
      .ready.filter((p) => ["ativo", "em_implantacao", "prospect"].includes(p.status))
      .map((p) => [p.id, p.core_property_id]),
  );
}

// O aceite da prévia vale apenas para estas linhas, destinos e base do fechamento.
async function previewBasis(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function planGroup(
  db: Db,
  links: Awaited<ReturnType<typeof linkedProperties>>,
  scope: Selection,
  rows: IncidentInput[],
): Promise<Plan> {
  const result: IncidentImportResult = {
    ...scope,
    revision: 0,
    basis: "",
    property: "Imóvel a conferir",
    codes: rows.map((r) => r.code),
    status: "blocked",
    message: "",
  };
  const stop = (message: string): Plan => ({ result: { ...result, message } });
  const core = links.get(scope.implementationId);
  if (!core) return stop("Confira o vínculo do imóvel com o Guia.");
  try {
    const doc = await readMonthDocument(db, scope);
    const { source, form, revision } = doc;
    if (source.core !== core || key(source) !== key(scope))
      return stop("O vínculo ou o mês da ficha mudou.");
    result.property = source.property;
    result.revision = revision;
    if (doc.protected || source.pixOpen || source.transfers.length)
      return stop("Mês protegido por Pix ou repasse.");
    if (doc.report) return stop("Mês fechado. O histórico foi preservado.");
    if (doc.changed) return stop("A origem mudou. Confira o rascunho antes de importar.");

    const current = form.incidents ?? [];
    const additions = [];
    for (const input of rows) {
      if (input.kind === "move") {
        const to = input.destinationId && links.get(input.destinationId);
        if (!to || to === core) return stop("Confira o imóvel de destino da transferência.");
      }
      const row = source.rows.find((r) => !r.item && r.code === input.code);
      const entry = row && buildIncident(input, row.id);
      if (!entry || !incidentMatches(entry, source))
        return stop("Confira o código, o imóvel e as datas da reserva no ADM.");
      if (current.some((i) => i.rowId === entry.rowId || i.code === input.code)) continue;
      additions.push(entry);
    }
    if (!additions.length)
      return {
        result: { ...result, status: "exists", message: "Já registrado. Nada foi alterado." },
      };

    const draft = saveSchema.parse({
      ...scope,
      revision,
      basis: doc.basis,
      action: "save",
      form: { ...form, incidents: [...current, ...additions] },
    });
    result.basis = await previewBasis([
      doc.basis,
      revision,
      rows,
      rows.map((r) => (r.destinationId ? links.get(r.destinationId) : null)),
    ]);
    result.status = "ready";
    result.message = [
      additions.length === 1 ? "1 novo registro." : additions.length + " novos registros.",
      additions.length < rows.length ? "Registros anteriores preservados." : "",
      source.owner ? "" : "Titular a vincular.",
    ]
      .filter(Boolean)
      .join(" ");
    return { result, draft };
  } catch {
    return {
      result: { ...result, status: "error", message: "Não foi possível conferir este mês." },
    };
  }
}

export async function processIncidentBatch(
  db: Db,
  batch: Batch,
  confirmation?: { actor: string; expected: Expected[] },
): Promise<IncidentImportResult[]> {
  const groups = new Map<string, { scope: Selection; rows: IncidentInput[] }>();
  for (const input of batch.rows) {
    const scope = { implementationId: input.implementationId, month: input.arrival.slice(0, 7) };
    const group = groups.get(key(scope)) ?? { scope, rows: [] };
    group.rows.push(input);
    groups.set(key(scope), group);
  }

  const expected = new Map(confirmation?.expected.map((e) => [key(e), e]));
  if (
    confirmation &&
    (!expected.size ||
      expected.size !== confirmation.expected.length ||
      confirmation.expected.some((e) => !groups.has(key(e))))
  )
    throw new Error("Confira a seleção da prévia.");

  const links = await linkedProperties(db);
  const plans = await mapSyncPool([...groups.values()], ({ scope, rows }) =>
    planGroup(db, links, scope, rows),
  );
  if (!confirmation) return plans.map((plan) => plan.result);

  // Só entra na gravação um grupo expressamente confirmado. O serviço do mês
  // revalida a base e cria uma revisão sem sobrescrever a versão anterior.
  return mapSyncPool(plans, async ({ result, draft }): Promise<IncidentImportResult> => {
    if (!draft) return result;
    const approved = expected.get(key(result));
    if (!approved || result.revision !== approved.revision || result.basis !== approved.basis)
      return {
        ...result,
        status: "blocked",
        message: "Prévia ausente ou desatualizada. Confira novamente.",
      };
    try {
      const revision = await saveMonthDocument(db, confirmation.actor, draft);
      return { ...result, revision, status: "saved", message: "Rascunho salvo para conferência." };
    } catch {
      return {
        ...result,
        status: "error",
        message: "Gravação não confirmada. Consulte o histórico antes de repetir.",
      };
    }
  });
}
