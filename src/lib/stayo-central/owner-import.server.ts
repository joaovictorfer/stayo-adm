import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabaseAdmin } from "../../integrations/supabase/client.server";
import { localISODate } from "../local-date";
import { readReviewScope, isUnderReview, isReviewError } from "../c1-review";
import { type gate, listAll } from "./sync.server";
import {
  readOwnerCandidates,
  resolveLocalOwner,
  selectCurrentOwner,
  type OwnerReview,
} from "./owner-import";

// Contrato restrito à proposta docs/proposals/owner-import-v1.sql.
// Não declarar a função como instalada nos tipos gerados do projeto.
type Params = {
  p_actor: string;
  p_project: string;
  p_property: string;
  p_updated_at: string;
  p_expected_owner: string | null;
  p_expected_core: string | null;
  p_local: string | null;
  p_core: string;
  p_name: string | null;
  p_phone: string | null;
  p_email: string | null;
};
type ImportDatabase = Database & {
  public: {
    Functions: { import_owner_v1: { Args: Params & { p_preview: boolean }; Returns: string } };
  };
};
type Context = { supabase: SupabaseClient<Database>; userId: string };
type Step = { mode: "preview" } | { mode: "confirm"; revision: string };
type Card = { id: string; code: string };

async function checkOrLink(params: Params, preview: boolean) {
  try {
    const db = supabaseAdmin as SupabaseClient<ImportDatabase>;
    const { data, error } = await db.rpc("import_owner_v1", { ...params, p_preview: preview });
    if (isReviewError(error)) return "review";
    if (
      !error &&
      (data === "linked" || data === "created" || data === "unchanged" || data === "review")
    )
      return data;
  } catch {
    // Não repassar resposta do banco, contatos ou detalhes de configuração ao cliente.
  }
  throw new Error("Importação indisponível. Confira as fichas e gere uma nova prévia.");
}

async function revisionFor(plan: unknown) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(plan)),
  );
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function handleOwnerImport(
  context: Context,
  http: Awaited<ReturnType<typeof gate>>,
  step: Step,
) {
  // A ferramenta é global, inclusive quando aberta a partir de um repasse.
  const db = context.supabase;
  const {
    data: projects,
    count,
    error,
  } = await db
    .from("implementation_projects")
    .select(
      "id, code, status, operational_status, owner_id, core_property_id, core_owner_id, updated_at, implementation_owners(owner_id, role)",
      { count: "exact" },
    )
    .not("core_property_id", "is", null);
  if (error || !projects || count !== projects.length)
    throw new Error("Não foi possível conferir todos os imóveis vinculados.");
  const today = localISODate();
  const scope = await readReviewScope(db);
  const excluded = projects.filter((p) =>
    isUnderReview(scope, { implementationId: p.id, corePropertyId: p.core_property_id }),
  );
  const selectedProjects = projects.filter((p) => !excluded.includes(p));
  const owners = selectedProjects.length ? readOwnerCandidates(await listAll(http, "owners")) : [];
  const review: OwnerReview[] = [];
  const pending: { card: Card; params: Params; prediction: "created" | "linked" }[] = [];
  const current: string[] = [];
  const flag = (card: Card, reason: string) => review.push({ ...card, reason });
  const recheck = "Confira a ficha, as partes, a conta e os convites existentes.";
  for (const p of excluded) flag({ id: p.id, code: p.code }, "Vínculo em revisão");
  for (const project of selectedProjects.sort((a, b) => a.id.localeCompare(b.id))) {
    const card = { id: project.id, code: project.code };
    const selected = selectCurrentOwner(project, owners, today);
    if (!selected.owner) {
      flag(card, selected.reason);
      continue;
    }
    const owner = selected.owner;
    if (
      !project.core_property_id ||
      !project.updated_at ||
      projects.some(
        (other) => other.id !== project.id && other.core_property_id === project.core_property_id,
      )
    ) {
      flag(card, "Confira o vínculo e a versão da ficha do imóvel.");
      continue;
    }
    if (
      (project.status === "ativo" || project.operational_status === "operacao") &&
      (!project.core_owner_id || !project.owner_id)
    ) {
      flag(card, "Vincular o titular mudaria a fase do portal para operação. Revise a ativação.");
      continue;
    }
    const records = await db
      .from("owner_records")
      .select("id, core_owner_id, lifecycle_status", { count: "exact" })
      .eq("core_owner_id", owner.id);
    if (records.error || !records.data || records.data.length !== records.count)
      throw new Error("Não foi possível conferir todos os cadastros no Admin.");
    const local = resolveLocalOwner(project, owner.id, records.data);
    if (local.reason !== undefined) {
      flag(card, local.reason);
      continue;
    }
    const name = owner.full_name?.trim();
    if (!local.id && !name) {
      flag(card, "Cadastro incompleto no APP.");
      continue;
    }
    const params = {
      p_actor: context.userId,
      p_project: project.id,
      p_property: project.core_property_id,
      p_updated_at: project.updated_at,
      p_expected_owner: project.owner_id,
      p_expected_core: project.core_owner_id,
      p_local: local.id,
      p_core: owner.id,
      p_name: local.id ? null : name || null,
      p_phone: local.id ? null : owner.whatsapp?.trim() || owner.phone?.trim() || null,
      p_email: local.id ? null : owner.email?.trim() || null,
    };
    const prediction = await checkOrLink(params, true);
    if (prediction === "review") flag(card, recheck);
    else if (prediction === "unchanged") current.push(card.id);
    else pending.push({ card, params, prediction });
  }

  // Nenhum primeiro vínculo arbitrário quando o mesmo cadastro mudaria
  // a relação com mais de uma ficha do lote.
  const multiplicity = new Map<string, number>();
  for (const { params } of pending)
    multiplicity.set(params.p_core, (multiplicity.get(params.p_core) ?? 0) + 1);
  const unique = pending.filter(({ card, params }) => {
    if (multiplicity.get(params.p_core) === 1) return true;
    flag(card, "Cadastro compartilhado. Confira todas as fichas da pessoa.");
    return false;
  });
  // A confirmação recalcula o lote inteiro antes da primeira escrita. O digest vincula
  // o usuário, a data, cada versão de ficha e os dados a criar sem enviá-los à tela.
  const revision = await revisionFor([
    context.userId,
    today,
    pending,
    current,
    review,
    projects.map((p) => [p.id, p.updated_at, p.core_property_id, p.owner_id, p.core_owner_id]),
  ]);
  if (step.mode === "confirm" && step.revision !== revision)
    throw new Error("A carteira mudou. Gere uma nova prévia antes de confirmar.");

  const created = new Set<string>();
  const eligible: string[] = [];
  for (const { card, params, prediction } of unique) {
    if (
      step.mode === "confirm" &&
      isUnderReview(await readReviewScope(db), {
        implementationId: params.p_project,
        corePropertyId: params.p_property,
      })
    ) {
      flag(card, "Vínculo em revisão");
      continue;
    }
    const state = step.mode === "preview" ? prediction : await checkOrLink(params, false);
    if (state === "review") flag(card, recheck);
    else if (state === "unchanged") current.push(card.id);
    else {
      if (state === "created") created.add(params.p_core);
      eligible.push(card.code);
    }
  }
  return {
    mode: step.mode,
    revision,
    linkedProperties: projects.length,
    created: created.size,
    linked: eligible.length,
    unchanged: current.length,
    eligible,
    review,
  };
}
