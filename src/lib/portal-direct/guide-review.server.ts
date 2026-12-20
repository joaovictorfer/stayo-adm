import { hashToken } from "../api/token-hash";
import type { GuideRow } from "./guide-nights";

// OD-G08. O Guia ainda retorna uma estadia cuja correspondência na coleta
// traz cancelamento e outro anúncio. Até revisão, omitir só o detalhe dessa
// estadia, inclusive em outro imóvel. Não persistir nem inferir cancelamento.
const underReview = new Set(["95806061e473e100c1a9c62621074cd2bd53d284cf00675dc813b9173ad9f898"]);

export async function flagReviews(rows: GuideRow[]): Promise<GuideRow[]> {
  return Promise.all(
    rows.map(async (row) => {
      if (!row.id || row.status === "cancelled" || row.is_block) return row;
      const key = await hashToken("guide-review:v1:" + row.id.toLowerCase());
      return underReview.has(key) ? { ...row, review: true } : row;
    }),
  );
}
