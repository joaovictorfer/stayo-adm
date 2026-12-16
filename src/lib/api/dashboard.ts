import { readPortfolioPages } from "./portfolio-pages";
import { queryOptions } from "@tanstack/react-query";

import { payoutClosingSummary } from "../payout-closing";
import { payoutFee } from "../payout-statement";
import { isPayoutPropertyEligible } from "../payout-properties";
import {
  isPropertyImplementing,
  isPropertyOperating,
  type PropertyOperationalStatus,
} from "../property-operation";
import { supabase } from "../../integrations/supabase/client";

/** A página inicial e o BI não precisam carregar proprietários, contatos ou notas das fichas. */
export const dashboardPortfolioQuery = (financeOnly: boolean) =>
  queryOptions({
    queryKey: ["implementations", "dashboard", financeOnly ? "repasses" : "carteira"],
    queryFn: async () => {
      let query = supabase
        .from("implementation_projects")
        .select(
          "id, code, nickname, condominium_name, unit, status, operational_status, core_property_id",
          {
            count: "exact",
          },
        )
        .order("created_at", { ascending: false })
        .order("id");
      if (financeOnly) query = query.eq("status", "ativo").not("core_property_id", "is", null);
      const data = await readPortfolioPages((from, to) => query.range(from, to));
      const rows = data.map((row) => {
        const operationalStatus: PropertyOperationalStatus =
          row.operational_status === "operacao" || row.operational_status === "implantacao"
            ? row.operational_status
            : "nao_classificado";
        return { ...row, operationalStatus };
      });
      return {
        operating: rows.filter(isPropertyOperating).length,
        implementing: rows.filter(isPropertyImplementing),
        payout: rows.filter(isPayoutPropertyEligible),
      };
    },
  });

/** Só consulta as colunas utilizadas pelo resumo de fechamento. */
export function dashboardPayoutQuery(month: string, ids: string[]) {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const from = `${month}-01`;
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

  return queryOptions({
    enabled: ids.length > 0,
    queryKey: ["payout", "closing", month, ids, "dashboard"],
    queryFn: async () => {
      const [res, exp, tr, cond] = await Promise.all([
        supabase
          .from("payout_reservations")
          .select(
            "implementation_id, payout_flow, checkin_date, checkout_date, guest_name, central_reservation_id, gross_cents, cleaning_cents, platform_fee_cents, owner_direct_cents, missing_amounts, notes",
            { count: "exact" },
          )
          .in("implementation_id", ids)
          .gte("checkin_date", from)
          .lte("checkin_date", to),
        supabase
          .from("property_expenses")
          .select("implementation_id, occurred_on, amount_cents, charged_to_owner", {
            count: "exact",
          })
          .in("implementation_id", ids)
          .gte("occurred_on", from)
          .lte("occurred_on", to),
        supabase
          .from("payout_transfers")
          .select("implementation_id, competence, amount_cents", { count: "exact" })
          .in("implementation_id", ids)
          .eq("competence", month),
        supabase
          .from("implementation_contract_conditions")
          .select("implementation_id, administration_fee", { count: "exact" })
          .in("implementation_id", ids),
      ]);
      for (const result of [res, exp, tr, cond]) {
        if (result.error) throw result.error;
        if (!result.data || result.count !== result.data.length)
          throw new Error("Consulta de repasses incompleta.");
      }
      const fees = Object.fromEntries(
        (cond.data ?? []).map((c) => [c.implementation_id, payoutFee(c.administration_fee)]),
      );
      const reservations = (res.data ?? []).map((row) => {
        const flow = row.payout_flow;
        if (flow !== "stayo" && flow !== "platform_auto")
          throw new Error("Modalidade de repasse indisponível.");
        return { ...row, payout_flow: flow } as const;
      });
      const expenses = exp.data ?? [];
      const transfers = tr.data ?? [];
      // Sem lançamentos, não há evidência para classificar o imóvel como "em dia".
      const withActivity = new Set(
        [...reservations, ...expenses, ...transfers].map((row) => row.implementation_id),
      );
      return payoutClosingSummary(
        month,
        ids.filter((id) => withActivity.has(id)),
        fees,
        reservations,
        expenses,
        transfers,
      );
    },
  });
}
