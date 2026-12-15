import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { ImplementationProject } from "@/types/core";
import type { OwnerOnboardingSubmission } from "@/types/owner-onboarding";
import { OWNER_ONBOARDING_SUBMISSIONS_KEY } from "./admin-client";
import { read } from "./local-store";
import { PortfolioAccessError } from "./portfolio";
import { readPortfolioPages } from "./portfolio-pages";
import { coreApi } from "./queries";
import { isLocalAdminSandbox, isSupabaseConfigured } from "./supabase-client";

type Registration = Pick<
  ImplementationProject,
  "id" | "code" | "ownerName" | "nickname" | "condominiumName" | "unit" | "status"
> & {
  linked: boolean;
  // Ausente = sem envio. Nulo = perfil já criado, ainda em preenchimento.
  submittedAt: string | null | undefined;
};

export function registrationState({
  status,
  submittedAt,
}: Pick<Registration, "status" | "submittedAt">) {
  if (status === "cancelado" || status === "nao_convertido") return "encerrados";
  if (submittedAt === undefined) return "aguardando";
  return submittedAt === null ? "preenchimento" : "recebidos";
}

async function readRegistrations(): Promise<Registration[]> {
  if (isLocalAdminSandbox()) {
    const submissions = new Map(
      read<OwnerOnboardingSubmission>(OWNER_ONBOARDING_SUBMISSIONS_KEY).map((row) => [
        row.implementationId,
        row.submittedAt,
      ]),
    );
    const { data } = await coreApi.implementations.list();
    return data.map(
      ({ id, code, ownerName, nickname, condominiumName, unit, status, ownerId }) => ({
        id,
        code,
        ownerName,
        nickname,
        condominiumName,
        unit,
        status,
        linked: !!ownerId,
        submittedAt: submissions.get(id),
      }),
    );
  }
  if (!isSupabaseConfigured()) throw new Error("Admin desconectado.");
  const { data: allowed, error } = await supabase.rpc("has_admin_role", {
    roles: ["super_admin", "admin", "commercial"],
  });
  if (error || allowed !== true) throw new PortfolioAccessError("Acesso não confirmado.");

  const projects = await readPortfolioPages((from, to) =>
    supabase
      .from("implementation_projects")
      .select(
        "id,code,nickname,condominium_name,unit,status,owner_id,owner_records(name),owner_onboarding_profiles(submitted_at)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );

  // Mesma precedência de ownerOnboarding.getSubmission. Um rascunho atual tem
  // prioridade até sobre um envio antigo. Limite o tamanho da URL do PostgREST.
  const missing = projects.filter((p) => p.owner_onboarding_profiles === null).map((p) => p.id);
  const legacy = new Map<string, string>();
  for (let offset = 0; offset < missing.length; offset += 100) {
    const ids = missing.slice(offset, offset + 100);
    const rows = await readPortfolioPages((from, to) =>
      supabase
        .from("owner_onboarding_submissions")
        .select("id:implementation_id,submitted_at", { count: "exact" })
        .in("implementation_id", ids)
        .order("implementation_id")
        .range(from, to),
    );
    for (const row of rows) {
      if (!ids.includes(row.id) || !row.submitted_at) throw new Error("Envio inválido.");
      legacy.set(row.id, row.submitted_at);
    }
  }

  return projects.map((p) => {
    const profile = p.owner_onboarding_profiles;
    if (profile !== null && profile?.submitted_at === undefined)
      throw new Error("Perfil incompleto.");
    return {
      id: p.id,
      code: p.code,
      ownerName: p.owner_records?.name ?? null,
      nickname: p.nickname,
      condominiumName: p.condominium_name,
      unit: p.unit,
      status: p.status,
      linked: !!p.owner_id,
      submittedAt: profile === null ? legacy.get(p.id) : profile.submitted_at,
    };
  });
}

export const ownerRegistrationStatusQuery = () =>
  queryOptions({
    queryKey: ["owner-onboarding", "status-list"],
    queryFn: readRegistrations,
    retry: false,
  });
