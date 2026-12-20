import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assignmentCommand, type AssignmentResult } from "./assignment-contract";

export const manageAssignments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(assignmentCommand)
  .handler(async ({ context, data }): Promise<AssignmentResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const { runAssignment } = await import("./assignment.server");
      const { supabaseAdmin } = await import("../../integrations/supabase/client.server");
      return await runAssignment(context.supabase, supabaseAdmin, context.userId, data);
    } catch {
      return { status: "unavailable" };
    }
  });
