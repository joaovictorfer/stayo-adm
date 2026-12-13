import { supabase } from "../../integrations/supabase/client";
import { opportunityTitle } from "../opportunity-state";
import { DEFAULT_SUPPLIER_CATEGORIES, PENDING_OTHER_NAME } from "../property-suppliers";
import { readPortfolioPages } from "./portfolio-pages";
import { isSupabaseConfigured } from "./supabase-client";

type PropertyReference = {
  code: string;
  nickname: string | null;
  condominium_name: string | null;
  unit: string | null;
};

export function portfolioProperty(project: PropertyReference | null) {
  if (!project?.code) return null;
  return {
    code: project.code,
    name: opportunityTitle({
      nickname: project.nickname,
      unit: project.unit,
      code: project.code,
      condominiumName: project.condominium_name,
    }),
  };
}

export function proposalStatusLabel(status: string | null) {
  switch (status) {
    case "draft":
      return "Rascunho";
    case "published":
      return "Publicada";
    case "accepted":
      return "Aceita";
    case "superseded":
      return "Substituída";
    default:
      return "Estado indisponível";
  }
}

export function listedProposalTotal(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** A lista não precisa de itens, aceite nominal ou conteúdo do snapshot. */
export async function readProposalPortfolio() {
  const rows = await readPortfolioPages((from, to) =>
    supabase
      .from("proposals")
      .select(
        "id,implementation_id,version,status,total,created_at,implementation_projects(code,nickname,condominium_name,unit)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  return rows.map((p) => ({
    id: p.id,
    implementationId: p.implementation_id,
    property: portfolioProperty(p.implementation_projects),
    version: p.version,
    status: p.status,
    total: listedProposalTotal(p.total),
    createdAt: p.created_at,
  }));
}

export const supplierEntriesQuery = () => ({
  queryKey: ["portfolio_supplier_entries"],
  retry: 1,
  queryFn: async () => {
    if (!isSupabaseConfigured()) throw new Error("Fornecedores desconectados");
    return readPortfolioPages((from, to) =>
      supabase
        .from("property_supplier_entries")
        .select(
          "id,implementation_id,category_key,other_name,service,answer,source,role,approx_date,reviewed_at,supplier_catalog(name),implementation_projects(code,nickname,condominium_name,unit)",
          { count: "exact" },
        )
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    );
  },
});

export type SupplierRecord = Awaited<
  ReturnType<ReturnType<typeof supplierEntriesQuery>["queryFn"]>
>[number];

export function supplierName(
  entry: Pick<SupplierRecord, "answer" | "supplier_catalog" | "other_name">,
) {
  switch (entry.answer) {
    case "catalog":
      return entry.supplier_catalog?.name?.trim() || "Empresa do catálogo indisponível";
    case "other":
      return entry.other_name?.trim() || PENDING_OTHER_NAME;
    case "not_applicable":
      return "Não se aplica";
    case "unknown":
      return "Não informado";
    default:
      return "Resposta indisponível";
  }
}

// A chave de uma categoria personalizada só é única dentro da implantação.
export function supplierCategoryLabels(
  categories: { implementation_id: string; key: string; label: string }[],
) {
  const standard = new Map(DEFAULT_SUPPLIER_CATEGORIES.map((c) => [c.key, c.label]));
  const byProperty = new Map(
    categories.map((c) => [c.implementation_id + ":" + c.key, c.label.trim()]),
  );
  return (entry: Pick<SupplierRecord, "implementation_id" | "category_key">) =>
    standard.get(entry.category_key) ||
    byProperty.get(entry.implementation_id + ":" + entry.category_key) ||
    "Categoria indisponível";
}

export const supplierCategoriesQuery = () => ({
  queryKey: ["portfolio_supplier_categories"],
  retry: 1,
  queryFn: async () => {
    if (!isSupabaseConfigured()) throw new Error("Categorias desconectadas");
    return readPortfolioPages((from, to) =>
      supabase
        .from("property_supplier_categories")
        .select("id,implementation_id,key,label", { count: "exact" })
        .order("id")
        .range(from, to),
    );
  },
});
