import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isGuideWindow } from "./calendar-contract";
import type { readGuideInventory } from "./inventory.server";

export type Inventory = Awaited<ReturnType<typeof readGuideInventory>> | { status: "unavailable" };
export const consultInventory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({ from: z.string().date(), until: z.string().date() }).strict().refine(isGuideWindow),
  )
  .handler(async ({ context, data }): Promise<Inventory> => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const { readGuideInventory } = await import("./inventory.server");
      return await readGuideInventory(
        context.supabase,
        context.userId,
        data.from,
        data.until,
        true,
      );
    } catch {
      return { status: "unavailable" };
    }
  });
