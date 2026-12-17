import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { addDaysISO, parseCalendarDate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import { isWithheld } from "./guide-scope";
import type { GuideNight } from "./guide-nights";

type Period = {
  from: string;
  until: string;
  state: GuideNight["state"];
  origin: GuideNight["origin"] | null;
};
export type AdminCalendarResult =
  | { status: "denied" | "review" | "unavailable" }
  | { status: "ready"; code: string; checkedAt: string; periods: Period[] };

// Uma estadia pode atravessar o mês. Sem datas confirmadas, mostrar apenas as
// noites observadas, agrupando intervalos contíguos do mesmo tipo.
function periods(nights: Record<string, GuideNight>) {
  const rows: Period[] = [];
  let previousHasDates = false;
  for (const day of Object.keys(nights).sort()) {
    const night = nights[day]!;
    const previous = rows.at(-1);
    const { checkIn, checkOut, state } = night;
    if (state === "occupied" && checkIn && checkOut) {
      if (previous?.from !== checkIn || previous.until !== checkOut)
        rows.push({ from: checkIn, until: checkOut, state, origin: night.origin ?? null });
      previousHasDates = true;
    } else {
      const until = addDaysISO(day, 1);
      if (!previousHasDates && previous?.state === state && previous.until === day) {
        previous.until = until;
      } else rows.push({ from: day, until, state, origin: null });
      previousHasDates = false;
    }
  }
  return rows;
}

export const consultGuideCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({
        implementationId: ownerSessionId,
        expectedPropertyId: ownerSessionId,
        month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
      })
      .strict(),
  )
  .handler(async ({ context, data }): Promise<AdminCalendarResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    async function access() {
      const profile = await context.supabase
        .from("admin_profiles")
        .select("id,role,active")
        .eq("id", context.userId)
        .maybeSingle();
      if (profile.error) return { status: "unavailable" } as const;
      if (
        !profile.data?.active ||
        profile.data.id !== context.userId ||
        !["admin", "super_admin"].includes(profile.data.role)
      )
        return { status: "denied" } as const;
      const result = await context.supabase
        .from("implementation_projects")
        .select("id,code,core_property_id,operational_status,updated_at")
        .eq("id", data.implementationId)
        .maybeSingle();
      if (result.error) return { status: "unavailable" } as const;
      const row = result.data;
      if (!row || row.id !== data.implementationId) return { status: "denied" } as const;
      // O ID da rota só detecta mudança de vínculo. A consulta usa o ID relido sob RLS.
      if (
        !/^IMP-\d{5}$/.test(row.code) ||
        row.core_property_id !== data.expectedPropertyId ||
        row.operational_status !== "operacao" ||
        isWithheld(row)
      )
        return { status: "review" } as const;
      return {
        status: "ok",
        propertyId: row.core_property_id,
        code: row.code,
        revision: row.updated_at,
      } as const;
    }

    try {
      const before = await access();
      if (before.status !== "ok") return before;
      const from = data.month + "-01";
      const next = parseCalendarDate(from)!;
      next.setUTCMonth(next.getUTCMonth() + 1);
      const { readAdminGuide } = await import("./guide.server");
      const guide = await readAdminGuide(before.propertyId, from, next.toISOString().slice(0, 10));
      const after = await access();
      if (after.status !== "ok") return after;
      if (after.code !== before.code || after.revision !== before.revision)
        return { status: "review" };
      return {
        status: "ready",
        code: guide.code,
        checkedAt: new Date().toISOString(),
        periods: periods(guide.nights),
      };
    } catch {
      return { status: "unavailable" };
    }
  });
