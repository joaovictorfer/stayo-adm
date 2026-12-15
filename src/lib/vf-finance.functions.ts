import { assertNotUnderReview, isReviewError, readFinancialScope } from "./c1-review";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { expensesTransmissionAllowed, operationalExpenseSchema, statementPath, statementQuerySchema, statementResponseSchema } from "./vf-finance-contract";

export const getVfStatements = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => statementQuerySchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
    if (error || allowed !== true) throw new Error("Acesso financeiro não autorizado.");
    const secret = process.env["STAYO_WEBHOOK_SECRET"];
    if (!secret) return { ok: false as const, status: 503, error: "Credencial financeira não configurada." };
    try {
      const response = await fetch(`https://vf-hub.lovable.app${statementPath(data)}`, {
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return { ok: false as const, status: response.status, error: response.status === 401 ? "O VF - Financeiro não reconheceu a credencial compartilhada." : `Consulta indisponível no VF - Financeiro (${response.status}).` };
      const parsed = statementResponseSchema.safeParse(await response.json());
      if (!parsed.success) return { ok: false as const, status: 502, error: "O demonstrativo recebido está fora do formato esperado." };
      return { ok: true as const, statement: parsed.data };
    } catch {
      return { ok: false as const, status: 502, error: "Não foi possível consultar o VF - Financeiro agora." };
    }
  });

// O contrato VF admite identificadores externos livres. Durante a revisão só transmitir
// quando o lançamento ou a tarefa persistidos comprovarem a identidade do imóvel.
async function checkExpense(
  db: SupabaseClient<Database>,
  expense: z.infer<typeof operationalExpenseSchema>["data"],
) {
  const scope = await readFinancialScope(db);
  if (!scope.active) return;
  const unavailable = () =>
    new Error("Vínculo em revisão. Confira a origem da despesa antes do envio.");
  if (!z.string().uuid().safeParse(expense.external_id).success) throw unavailable();
  let id: string | null = null;
  let taskId: string | null = expense.external_id;
  if (expense.kind === "despesa_operacional") {
    const { data, error } = await db
      .from("op_expenses")
      .select("implementation_id,task_id")
      .eq("id", expense.external_id)
      .single();
    if (error || !data) throw unavailable();
    id = data.implementation_id;
    taskId = data.task_id;
  }
  if (taskId) {
    const { data, error } = await db
      .from("op_tasks")
      .select("implementation_id,payout_reservation_id")
      .eq("id", taskId)
      .single();
    if (error || !data || (id && data.implementation_id !== id)) throw unavailable();
    assertNotUnderReview(scope, { taskId, reservationId: data.payout_reservation_id });
    id = data.implementation_id;
  }
  if (!id) throw unavailable();
  const { data, error } = await db
    .from("implementation_projects")
    .select("id,core_property_id")
    .eq("id", id)
    .single();
  if (
    error ||
    !data ||
    ![data.id, data.core_property_id].includes(expense.property.external_id.toLowerCase())
  ) {
    throw unavailable();
  }
  assertNotUnderReview(await readFinancialScope(db), {
    implementationId: data.id,
    corePropertyId: data.core_property_id,
    taskId,
  });
}

export const sendVfOperationalExpense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ confirmed: z.literal(true), expense: operationalExpenseSchema }).strict().parse(input))
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
    if (error || allowed !== true) throw new Error("Acesso financeiro não autorizado.");
    if (!expensesTransmissionAllowed(process.env["VF_FINANCE_EXPENSES_ENABLED"], data.confirmed)) {
      return { ok: false, status: 403, error: "Envio de despesas bloqueado até autorização explícita de ativação." };
    }
    const secret = process.env["STAYO_WEBHOOK_SECRET"];
    if (!secret) return { ok: false, status: 503, error: "Credencial financeira não configurada." };
    await checkExpense(context.supabase, data.expense.data);
    const id = z.string().uuid().safeParse(data.expense.data.external_id);
    const { withReviewLease } = await import("./c1-upload.server");
    try {
      return await withReviewLease("vf", id.success ? id.data : null, async () => {
        await checkExpense(context.supabase, data.expense.data);
        const response = await fetch("https://vf-hub.lovable.app/api/public/stayo-expenses", {
          method: "POST",
          headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
          body: JSON.stringify(data.expense),
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok)
          return {
            ok: false,
            status: response.status,
            error: `Envio recusado pelo VF - Financeiro (${response.status}).`,
          };
        const result = z
          .object({ status: z.enum(["created", "updated", "duplicate", "error"]) })
          .parse(await response.json());
        return { ok: result.status !== "error", status: response.status, result: result.status };
      });
    } catch (error) {
      if (isReviewError(error)) throw new Error("Vínculo em revisão");
      return {
        ok: false,
        status: 502,
        error: "Envio pendente de conferência. Não repita o envio antes da conciliação.",
      };
    }
  });