import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { selectionSchema } from "./payout-month-document";
import {
  readExpenseReceipts,
  saveExpenseReceipt,
  changeExpenseReceipt,
} from "./payout-expense-receipts.server";

export const listExpenseReceipts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) =>
    selectionSchema.extend({ expectedOwnerId: z.string().uuid().optional() }).parse(value),
  )
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    return readExpenseReceipts(context.supabase, data);
  });

export const uploadExpenseReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: FormData) => {
    if (!(value instanceof FormData)) throw new Error("Anexe um recibo.");
    return selectionSchema
      .extend({
        expenseId: z.string().uuid(),
        expectedOwnerId: z.string().uuid(),
        file: z.instanceof(File),
        share: z.enum(["true", "false"]).transform((value) => value === "true"),
      })
      .parse(Object.fromEntries(value));
  })
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    return saveExpenseReceipt(context.supabase, context.userId, data);
  });

export const setExpenseReceiptSharing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value) =>
    selectionSchema
      .extend({
        expectedOwnerId: z.string().uuid(),
        expenseId: z.string().uuid(),
        receiptId: z.string().regex(/^[a-f0-9]{64}$/),
        revision: z.number().int().min(0).max(99999998),
        share: z.boolean(),
      })
      .parse(value),
  )
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    return changeExpenseReceipt(context.supabase, context.userId, data);
  });
