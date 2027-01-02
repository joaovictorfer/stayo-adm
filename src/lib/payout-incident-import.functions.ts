import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { incidentBatchSchema } from "./payout-incidents";
import { selectionSchema } from "./payout-month-document";
import { processIncidentBatch } from "./payout-incident-import.server";

const confirmationSchema = z
  .object({
    batch: incidentBatchSchema,
    expected: selectionSchema
      .extend({
        revision: z.number().int().safe().nonnegative(),
        basis: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .array()
      .min(1)
      .max(100),
  })
  .strict();

export const getIncidentPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => {
    const parsed = incidentBatchSchema.safeParse(input);
    if (!parsed.success) throw new Error("Confira o formato e as referências do arquivo.");
    return parsed.data;
  })
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await processIncidentBatch(context.supabase, data);
    } catch {
      throw new Error(
        "Não foi possível conferir o arquivo. Verifique o acesso financeiro e o Guia.",
      );
    }
  });

export const importIncidentDrafts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => {
    const parsed = confirmationSchema.safeParse(input);
    if (!parsed.success) throw new Error("Confira o arquivo e a seleção da prévia.");
    return parsed.data;
  })
  .handler(async ({ context, data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await processIncidentBatch(context.supabase, data.batch, {
        actor: context.userId,
        expected: data.expected,
      });
    } catch {
      throw new Error("Verifique o acesso financeiro, a prévia e o histórico antes de repetir.");
    }
  });
