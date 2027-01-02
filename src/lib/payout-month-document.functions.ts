import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { selectionSchema, saveSchema } from "./payout-month-document";
import {
  readMonthDocument,
  saveMonthDocument,
  readClosedPdf,
} from "./payout-month-document.server";

export const getMonthDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) => selectionSchema.parse(value))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await readMonthDocument(context.supabase, data);
    } catch {
      throw new Error(
        "Não foi possível abrir a versão financeira. Confira seu acesso e o vínculo do imóvel.",
      );
    }
  });
export const getClosedDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) =>
    selectionSchema
      .extend({ version: z.number().int().positive(), historical: z.boolean().default(true) })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return await readClosedPdf(context.supabase, data, data.version, data.historical);
    } catch {
      throw new Error("Não foi possível recuperar o relatório.");
    }
  });
export const putMonthDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) => saveSchema.parse(value))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try {
      return {
        ok: true as const,
        revision: await saveMonthDocument(context.supabase, context.userId, data),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      return {
        ok: false as const,
        message: [
          "Confira as datas, o imóvel e as reservas no Guia.",
          "Há reservas divergentes ou duplicadas.",
          "Reserva ativa fora do cálculo. Revise a importação.",
          "Os dados mudaram. Recarregue o mês antes de continuar.",
          "O fechamento mudou. Atualize antes de salvar novamente.",
          "Confira os campos pendentes.",
          "Acesso financeiro restrito.",
          "Vincule o proprietário antes de validar o acerto.",
        ].includes(message)
          ? message
          : "Gravação não confirmada. Confira o vínculo e recarregue o histórico antes de tentar novamente.",
      };
    }
  });
