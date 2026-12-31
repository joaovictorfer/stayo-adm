import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readMonthlyAudit, confirmMonthlyFlow, recordReceipt } from "./payout-audit.server";

const selection = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).strict();

export const readPayoutAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => selection.parse(input))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      const audits = await readMonthlyAudit(context.supabase, data.month);
      const { withDocumentStatus } = await import("../payout-month-document.server");
      return await withDocumentStatus(context.supabase, data.month, audits);
    } catch {
      // Nenhum detalhe do provedor, do titular ou das consultas sai no erro.
      throw new Error(
        "Não foi possível conferir o mês no ADM e no Guia. Verifique o acesso e tente novamente.",
      );
    }
  });

const confirmation = selection.extend({
  implementationId: z.string().uuid(),
  snapshot: z
    .array(
      z
        .object({ id: z.string().uuid(), updated_at: z.string().datetime({ offset: true }) })
        .strict(),
    )
    .min(1)
    .max(100),
  reason: z.string().trim().min(10).max(300),
});

export const confirmPayoutFlow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => confirmation.parse(input))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await confirmMonthlyFlow(context.supabase, data);
    } catch {
      throw new Error("Confira a seleção e atualize o fechamento antes de tentar novamente.");
    }
  });

const cents = z.number().int().safe().nonnegative();
const receipt = selection
  .extend({
    implementationId: z.string().uuid(),
    id: z.string().uuid(),
    updated_at: z.string().datetime({ offset: true }),
    revision: z.number().int().nonnegative(),
    amount: cents,
    confirmation: cents,
    limit: cents,
    reason: z.string().trim().min(10).max(300),
  })
  .refine((r) => r.amount === r.confirmation && r.amount <= r.limit, "Valor divergente.");

export const recordPayoutReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => receipt.parse(input))
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await recordReceipt(context.supabase, data);
    } catch {
      throw new Error("A reserva ou a conferência mudou. Confira o mês e tente novamente.");
    }
  });

export const readPayoutTracking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { readTracking } = await import("./payout-tracking.server");
    try {
      return await readTracking(context.supabase);
    } catch {
      throw new Error("Não foi possível verificar a sincronização.");
    }
  });
export const setPayoutTracking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        implementationId: z.string().uuid(),
        propertyId: z.string().uuid(),
        enabled: z.boolean(),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { changeTracking } = await import("./payout-tracking.server");
    try {
      return await changeTracking(context.supabase, data);
    } catch {
      throw new Error("Confira o vínculo e o estado da ficha antes de tentar novamente.");
    }
  });
