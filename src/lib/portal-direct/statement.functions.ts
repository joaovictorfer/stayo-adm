import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { statementCommand, type StatementState } from "./statement-contract";

export const manageStatement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(statementCommand)
  .handler(async ({ context, data }): Promise<StatementState> => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const { runStatement } = await import("./statement.server");
      const { supabaseAdmin } = await import("../../integrations/supabase/client.server");
      return await runStatement(context.supabase, supabaseAdmin, context.userId, data);
    } catch {
      return { status: "unavailable" };
    }
  });
