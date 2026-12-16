import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { addDaysISO, parseCalendarDate } from "../local-date";
import { propertyLabel } from "../property-label";
import type { PropertyOperationalStatus } from "../property-operation";
import { readPortfolioPages } from "./portfolio-pages";
import { inactiveStayFilter } from "./op-reservation-filter";
import { isSupabaseConfigured } from "./supabase-client";

type Project = Pick<
  Tables<"implementation_projects">,
  | "id"
  | "core_property_id"
  | "nickname"
  | "code"
  | "city"
  | "condominium_id"
  | "condominium_name"
  | "unit"
  | "capacity"
  | "operational_status"
  | "status"
  | "updated_at"
>;
type Stay = Pick<
  Tables<"payout_reservations">,
  | "id"
  | "central_reservation_id"
  | "reservation_code"
  | "implementation_id"
  | "channel"
  | "checkin_date"
  | "checkout_date"
  | "updated_at"
> & {
  implementation_projects: Pick<
    Project,
    "code" | "nickname" | "condominium_name" | "unit" | "core_property_id"
  > | null;
};

export class PortfolioAccessError extends Error {}

// Sob RLS, uma leitura fora do escopo pode retornar uma lista vazia sem erro.
async function requireReader(domain: "stays" | "properties") {
  if (!isSupabaseConfigured()) throw new Error("Admin desconectado.");
  const { data, error } = await supabase.rpc("has_admin_role", {
    roles:
      domain === "stays"
        ? ["super_admin", "admin", "operations", "finance"]
        : ["super_admin", "admin", "operations", "viewer"],
  });
  if (error || data !== true)
    throw new PortfolioAccessError("Não foi possível confirmar a permissão.");
}

const uuid = z.string().uuid();
export function linkedProperties(projects: Project[]) {
  const known = new Set<string>();
  return projects.map((p) => {
    const id = uuid.safeParse(p.core_property_id);
    if (!id.success || known.has(id.data)) throw new Error("Confira os vínculos com o APP.");
    known.add(id.data);
    const operationalStatus: PropertyOperationalStatus =
      p.operational_status === "operacao" || p.operational_status === "implantacao"
        ? p.operational_status
        : "nao_classificado";
    return {
      id: id.data,
      implementationId: p.id,
      name: propertyLabel(p),
      code: p.code,
      city: p.city,
      condominiumId: p.condominium_id,
      condominiumName: p.condominium_name,
      unit: p.unit,
      capacity: p.capacity,
      status: p.status,
      operationalStatus,
      updatedAt: p.updated_at,
    };
  });
}

export const linkedPropertiesQuery = () =>
  queryOptions({
    queryKey: ["implementations", "linked-properties"],
    retry: false,
    queryFn: async () => {
      await requireReader("properties");
      const projects = await readPortfolioPages((from, to) =>
        supabase
          .from("implementation_projects")
          .select(
            "id, core_property_id, code, nickname, city, condominium_id, condominium_name, unit, capacity, operational_status, status, updated_at",
            { count: "exact" },
          )
          .not("core_property_id", "is", null)
          .order("id")
          .range(from, to),
      );
      return linkedProperties(projects).sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR", { numeric: true }),
      );
    },
  });

export function operationalStay(r: Stay) {
  if (
    !parseCalendarDate(r.checkin_date) ||
    !parseCalendarDate(r.checkout_date) ||
    r.checkout_date < r.checkin_date
  )
    throw new Error("Não foi possível conferir o período das reservas.");
  const project = r.implementation_projects;
  return {
    id: r.id,
    centralId: r.central_reservation_id,
    code: r.reservation_code,
    propertyId: project?.core_property_id ?? null,
    implementationId: r.implementation_id,
    propertyName: project ? propertyLabel(project) : null,
    checkin: r.checkin_date,
    checkout: r.checkout_date,
    channel: r.channel,
    updatedAt: r.updated_at,
  };
}

export type OperationalStay = ReturnType<typeof operationalStay>;

// A mesma cópia da Agenda. A lista não precisa de CPF, contato, nome ou valores financeiros.
const stayFields =
  "id, central_reservation_id, reservation_code, implementation_id, channel, checkin_date, checkout_date, updated_at, implementation_projects(code, nickname, condominium_name, unit, core_property_id)";

export const operationalStaysQuery = (implementationId?: string) =>
  queryOptions({
    queryKey: ["op-movements", "stays", implementationId ?? null],
    retry: false,
    queryFn: async () => {
      await requireReader("stays");
      const stays = await readPortfolioPages((from, to) => {
        let query = supabase
          .from("payout_reservations")
          .select(stayFields, { count: "exact" })
          .not("missing_amounts", "cs", inactiveStayFilter);
        if (implementationId) query = query.eq("implementation_id", implementationId);
        return query.order("checkin_date").order("id").range(from, to);
      });
      return stays.map(operationalStay);
    },
  });

export const operationalStayQuery = (id: string) =>
  queryOptions({
    queryKey: ["op-movements", "stay", id],
    retry: false,
    queryFn: async () => {
      if (!uuid.safeParse(id).success) return null;
      await requireReader("stays");
      // Novos links usam o ID da linha local. Links anteriores podem usar o UUID do APP.
      const { data, error } = await supabase
        .from("payout_reservations")
        .select(stayFields)
        .not("missing_amounts", "cs", inactiveStayFilter)
        .or(`id.eq.${id},central_reservation_id.eq.${id}`)
        .maybeSingle();
      if (error) throw error;
      return data ? operationalStay(data) : null;
    },
  });

export type Period = "abertas" | "30dias" | "inhouse" | "arquivadas";
export function inPeriod(
  stay: Pick<OperationalStay, "checkin" | "checkout">,
  period: Period,
  today: string,
) {
  switch (period) {
    case "abertas":
      return stay.checkout >= today;
    case "30dias":
      return stay.checkin >= today && stay.checkin < addDaysISO(today, 30);
    case "inhouse":
      return stay.checkin <= today && stay.checkout > today;
    case "arquivadas":
      return stay.checkout < today;
  }
}

export function stayCalendarLabel(
  stay: Pick<OperationalStay, "checkin" | "checkout">,
  today: string,
) {
  if (stay.checkout === today && stay.checkin === today) return "Entrada e saída hoje";
  if (stay.checkout === today) return "Saída hoje";
  if (stay.checkin === today) return "Entrada hoje";
  if (stay.checkout < today) return "Período encerrado";
  return stay.checkin > today ? "Próxima estadia" : "Período em curso";
}
