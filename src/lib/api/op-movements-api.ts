import { queryOptions } from "@tanstack/react-query";

import { supabase } from "../../integrations/supabase/client";
import { buildMovements } from "../op-movements";
import { addDaysISO, parseCalendarDate } from "../local-date";
import { readPortfolioPages } from "./portfolio-pages";
import { inactiveStayFilter } from "./op-reservation-filter";
import { propertyLabel } from "../property-label";

/** Entradas/saídas de hóspedes a partir das reservas já importadas no Admin (somente leitura; sem CPF). */
export const opMovementsQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ["op-movements", from, to],
    retry: 1,
    queryFn: async () => {
      // Busca uma margem de 1 dia para detectar viradas na borda do período.
      const data = await readPortfolioPages((first, last) =>
        supabase
          .from("payout_reservations")
          .select(
            "id, implementation_id, guest_name, checkin_date, checkout_date, channel, implementation_projects(code, nickname, condominium_name, unit)",
            { count: "exact" },
          )
          .not("missing_amounts", "cs", inactiveStayFilter)
          .lte("checkin_date", addDaysISO(to, 1))
          .gte("checkout_date", from)
          .order("id")
          .range(first, last),
      );
      const rows = data.map((r) => {
        if (
          !r.checkin_date ||
          !r.checkout_date ||
          !parseCalendarDate(r.checkin_date) ||
          !parseCalendarDate(r.checkout_date) ||
          r.checkout_date < r.checkin_date
        ) {
          throw new Error("Não foi possível conferir o período das reservas.");
        }
        const p = r.implementation_projects;
        return {
          id: r.id,
          implementationId: r.implementation_id,
          property: p ? propertyLabel(p) : "Imóvel",
          guest: r.guest_name,
          checkin: r.checkin_date,
          checkout: r.checkout_date,
          channel: r.channel,
        };
      });
      return buildMovements(rows, from, to);
    },
  });
