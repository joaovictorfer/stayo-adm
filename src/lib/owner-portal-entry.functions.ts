import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isOwnerPortalCode, ownerPortalCode } from "./owner-portal-code";
import { eligibleOwnerAccount, ownerSessionId } from "./owner-portal-eligibility";

const input = z.object({ code: z.string() }).strict();

type EntryResult = { status: "ok" | "denied" | "unavailable" };

// O código só confere o endereço da conta autenticada. Não procura cadastros
// pelo código, não cria vínculos e não autoriza acesso aos dados dos imóveis.
export const checkOwnerPortalEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(input)
  .handler(async ({ data, context }): Promise<EntryResult> => {
    if (!isOwnerPortalCode(data.code) || !ownerSessionId.safeParse(context.userId).success)
      return { status: "denied" };

    try {
      const result = await context.supabase
        .from("owner_portal_accounts")
        .select("id,owner_id,role,owner_records!inner(id,lifecycle_status)")
        .eq("id", context.userId)
        .maybeSingle();
      if (result.error) return { status: "unavailable" };
      const row = eligibleOwnerAccount.safeParse(result.data);
      if (!row.success || row.data.id !== context.userId) return { status: "denied" };
      const expected = await ownerPortalCode(row.data.owner_id);
      return { status: expected === data.code ? "ok" : "denied" };
    } catch {
      return { status: "unavailable" };
    }
  });
