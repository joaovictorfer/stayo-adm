import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { ManagementResult } from "./link.server";

export const manageOwnerLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z
      .object({ ownerId: z.string().uuid(), action: z.enum(["status", "issue", "revoke"]) })
      .strict(),
  )
  .handler(async ({ context, data }): Promise<ManagementResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const profile = await context.supabase
        .from("admin_profiles")
        .select("id,role,active")
        .eq("id", context.userId)
        .maybeSingle();
      if (profile.error) return { status: "unavailable" };
      if (
        !profile.data?.active ||
        profile.data.id !== context.userId ||
        !["admin", "super_admin", "commercial"].includes(profile.data.role)
      )
        return { status: "denied" };
      const target = await context.supabase
        .from("owner_records")
        .select("id")
        .eq("id", data.ownerId)
        .maybeSingle();
      if (target.error) return { status: "unavailable" };
      if (target.data?.id !== data.ownerId) return { status: "denied" };
      const { manage } = await import("./link.server");
      const { supabaseAdmin } = await import("../../integrations/supabase/client.server");
      return await manage(
        supabaseAdmin,
        data.ownerId,
        context.userId,
        data.action,
        profile.data.role === "commercial",
      );
    } catch {
      return { status: "unavailable" };
    }
  });
