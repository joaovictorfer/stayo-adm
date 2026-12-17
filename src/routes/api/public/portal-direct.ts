import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/portal-direct")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { serveDirect } = await import("../../../lib/portal-direct/access.server");
        const { supabaseAdmin } = await import("../../../integrations/supabase/client.server");
        return serveDirect(request, supabaseAdmin);
      },
    },
  },
});
