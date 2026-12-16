import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const uuid = z.string().uuid();
const command = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("issue"),
      ownerId: uuid,
      expectedSubject: uuid,
      ttlHours: z.number().int().min(1).max(2160),
    })
    .strict(),
  z.object({ action: z.literal("revoke"), ownerId: uuid }).strict(),
]);

export type ManagementCommand = z.infer<typeof command>;

export type ManagementResult =
  | { ok: true; action: "issue"; url: string; expiresAt: string }
  | { ok: true; action: "revoke" }
  | { ok: false; code: "disabled" | "scope" | "unavailable" | "forbidden" };

/** A origem do Admin é distinta da página que recebe o link pessoal. */
export const changeCalendarAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(command)
  .handler(async ({ context, data }): Promise<ManagementResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const req = getRequest();
    const origin = process.env["OWNER_CALENDAR_ADMIN_ORIGIN"];
    if (!origin) return { ok: false, code: "disabled" };
    if (
      req.method !== "POST" ||
      !origin.startsWith("https://") ||
      new URL(req.url).origin !== origin ||
      req.headers.get("origin") !== origin ||
      !uuid.safeParse(context.userId).success
    )
      return { ok: false, code: "forbidden" };

    const jwt = req.headers.get("authorization")?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/)?.[1];
    if (!jwt) return { ok: false, code: "forbidden" };
    try {
      // Revalidar o mesmo JWT no Auth antes de delegar à função de serviço.
      const { data: current, error } = await context.supabase.auth.getUser(jwt);
      if (error || current.user?.id !== context.userId || current.user.is_anonymous)
        return { ok: false, code: "forbidden" };
      const role = await context.supabase.rpc("has_admin_role", {
        roles: ["super_admin", "admin"],
      });
      if (role.error || role.data !== true) return { ok: false, code: "forbidden" };
      const { manageOwnerCalendar } = await import("./management.server");
      const result = await manageOwnerCalendar(context.userId, data);
      if (!result.ok) return { ok: false, code: result.code };
      if (data.action === "revoke") return { ok: true, action: "revoke" };
      if (!result.url || !result.expiresAt || !Number.isFinite(Date.parse(result.expiresAt))) {
        return { ok: false, code: "unavailable" };
      }
      return { ok: true, action: "issue", url: result.url, expiresAt: result.expiresAt };
    } catch {
      // Nunca propagar a resposta interna, uma URL pessoal ou erro bruto ao cliente.
      return { ok: false, code: "unavailable" };
    }
  });
