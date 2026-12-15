import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Recorrência (15 min): puxa as próximas reservas do Guia para todos os imóveis em operação vinculados. */
export const Route = createFileRoute("/api/public/jobs/sync-reservations")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) {
          const denied = authFailure.status === 401 || authFailure.status === 403;
          return Response.json(
            {
              ok: false,
              status: denied ? "unauthorized" : "unavailable",
              authorizationFailures: denied ? 1 : 0,
            },
            { status: authFailure.status },
          );
        }
        const token = process.env["STAYO_API_TOKEN"];
        if (!token) return Response.json({ ok: false, status: "unavailable" }, { status: 503 });
        const { createCentralHttp } = await import("@/lib/stayo-central/http.server");
        const { runUpcomingSync } = await import("@/lib/stayo-central/sync.server");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
          new Date(),
        );
        const { issues, ...result } = await runUpcomingSync(
          { supabase: supabaseAdmin },
          createCentralHttp({ token }),
          today,
          3,
        );
        const outage = result.status === "unavailable" || result.status === "unauthorized";
        // Cron receives aggregate counters and administrative codes only.
        return Response.json(
          {
            ...result,
            issueCount: issues.length,
            ok: result.status === "completed",
            partial: result.status === "contained" || result.status === "degraded",
          },
          { status: outage ? 503 : 200, headers: { "Cache-Control": "private, no-store" } },
        );
      },
    },
  },
});
