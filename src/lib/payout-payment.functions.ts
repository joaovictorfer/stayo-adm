import { assertNotUnderReview, isReviewError, readReviewScope } from "./c1-review";
import { propertyLabel } from "@/lib/property-label";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildPayoutPix, payoutPixReference, receiptMime, receiptLimit } from "./payout-pix";
import type { PayoutPaymentRequest } from "@/types/core";
import { validateReceiptDocument } from "./pdf/payout-receipt-pdf";
import { assertPayoutPaymentReady } from "./payout-payment-readiness";

async function checkPayoutScope(
  db: Parameters<typeof readReviewScope>[0],
  implementationId: string,
) {
  assertNotUnderReview(await readReviewScope(db), { implementationId });
}

async function assertServerPayoutReady(supabase: any, implementationId: string, competence: string) {
  const { data, error } = await supabase.rpc("admin_payout_context", { p_implementation_id: implementationId, p_competence: competence });
  if (isReviewError(error)) throw new Error("Vínculo em revisão");
  if (error || !data) throw new Error("Não foi possível validar o fechamento atual.");
  return assertPayoutPaymentReady(competence, data as any);
}

const selection = z.object({ implementationId: z.string().uuid(), competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
export const preparePayoutPayment = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(input => selection.parse(input)).handler(async ({ data, context }) => {
  setResponseHeader("Cache-Control", "no-store");
  await assertServerPayoutReady(context.supabase, data.implementationId, data.competence);
    await checkPayoutScope(context.supabase, data.implementationId);
  const { data: row, error } = await context.supabase.rpc("admin_prepare_payout", { p_implementation_id: data.implementationId, p_competence: data.competence });
  if (error) throw new Error(error.message);
  const request = row as unknown as PayoutPaymentRequest;
  const { data: property, error: propertyError } = await context.supabase.from("implementation_projects").select("code,condominium_name,unit,nickname").eq("id", request.implementation_id).single();
  if (propertyError || !property) throw new Error("Não foi possível identificar o imóvel do repasse.");
  const reference = { property: propertyLabel(property), unit: property.unit || property.code, competence: request.competence };
    if (request.implementation_id !== data.implementationId)
      throw new Error("Repasse indisponível.");
    await checkPayoutScope(context.supabase, request.implementation_id);
  const code = buildPayoutPix(request.snapshot.recipient, Number(request.amount_cents), request.id, reference);
  return { request, code, identification: payoutPixReference(request.id, reference) };
});
export const finalizePayoutPayment = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator((input: FormData) => {
  if (!(input instanceof FormData)) throw new Error("Comprovante obrigatório.");
  const file = input.get("file");
  if (!(file instanceof File) || !file.size || file.size > receiptLimit) throw new Error("Envie comprovante de até 10 MB.");
  return { ...z.object({ requestId: z.string().uuid(), amount: z.coerce.number().int().positive(), paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), confirmed: z.literal("true") }).parse(Object.fromEntries(input)), file };
}).handler(async ({ data, context }) => {
  setResponseHeader("Cache-Control", "no-store");
  const { data: allowed } = await context.supabase.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
  if (allowed !== true) throw new Error("Acesso financeiro restrito.");
  const { data: request, error } = await context.supabase.from("payout_payment_requests").select("id,implementation_id,competence,transfer_id,created_by").eq("id", data.requestId).single();
  if (error || !request || request.created_by !== context.userId) throw new Error("Repasse indisponível.");
    if (request.transfer_id) {
      await checkPayoutScope(context.supabase, request.implementation_id);
      return { transferId: request.transfer_id };
    }
  await assertServerPayoutReady(context.supabase, request.implementation_id, request.competence);
    await checkPayoutScope(context.supabase, request.implementation_id);
  const bytes = new Uint8Array(await data.file.arrayBuffer());
  const mime = receiptMime(bytes);
  try { await validateReceiptDocument(bytes, mime); } catch { throw new Error("Comprovante corrompido ou protegido. Envie PDF, JPG ou PNG legível."); }
  const path = `${request.implementation_id}/${request.id}/receipt`;
  // Privileged storage writes are confined to validated financial evidence; reads remain user-scoped.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const bucket = supabaseAdmin.storage.from("payout-receipts");
    // A solicitação foi resolvida com a sessão do operador. O arquivo usa o cliente privilegiado.
    // A validação pode atravessar uma ativação. Reconsultar antes de cada efeito externo.
    await checkPayoutScope(context.supabase, request.implementation_id);
    const { withReviewLease } = await import("./c1-upload.server");
    return withReviewLease("receipt", request.id, async () => {
      const { error: uploadError } = await bucket.upload(path, bytes, {
        contentType: mime,
        upsert: false,
      });
      await checkPayoutScope(context.supabase, request.implementation_id);
      if (uploadError) {
        const { data: latest } = await context.supabase
          .from("payout_payment_requests")
          .select("transfer_id")
          .eq("id", request.id)
          .single();
        if (latest?.transfer_id) return { transferId: latest.transfer_id };
        throw new Error(
          "Comprovante não salvo. Aguarde e atualize o histórico antes de tentar novamente.",
        );
      }
      const { data: transferId, error: saveError } = await context.supabase.rpc(
        "admin_finalize_payout",
        {
          p_request_id: request.id,
          p_amount: data.amount,
          p_paid_on: data.paidOn,
          p_path: path,
          p_name: data.file.name.slice(0, 200),
          p_mime: mime,
          p_size: bytes.length,
        },
      );
      if (saveError) {
        // Resposta perdida ou ativação durante o upload não autoriza apagar evidência.
        if (isReviewError(saveError)) throw new Error("Vínculo em revisão");
        const { data: latest, error: readError } = await context.supabase
          .from("payout_payment_requests")
          .select("implementation_id,transfer_id,receipt_path")
          .eq("id", request.id)
          .single();
        if (
          !readError &&
          latest?.implementation_id === request.implementation_id &&
          !latest.transfer_id &&
          !latest.receipt_path
        ) {
          await checkPayoutScope(context.supabase, latest.implementation_id);
          await bucket.remove([path]);
        }
        throw new Error(saveError.message);
      }
      return { transferId };
    });
});
export const listPayoutReceipts = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(input => selection.parse(input)).handler(async ({ data, context }) => {
  setResponseHeader("Cache-Control", "no-store");
  const { data: allowed } = await context.supabase.rpc("has_admin_role", { roles: ["super_admin", "admin", "finance"] });
  if (allowed !== true) throw new Error("Acesso financeiro restrito.");
    await checkPayoutScope(context.supabase, data.implementationId);
  const { data: rows, error } = await context.supabase.from("payout_payment_requests").select("id,transfer_id,receipt_path,receipt_name,receipt_mime").eq("implementation_id", data.implementationId).eq("competence", data.competence).not("transfer_id", "is", null).order("created_at");
  if (error) throw new Error("Não foi possível consultar comprovantes.");
    const receipts = await Promise.all(
      rows.map(async (row) => {
    if (!row.receipt_path) throw new Error("Comprovante ausente.");
    const { data: url, error } = await context.supabase.storage.from("payout-receipts").createSignedUrl(row.receipt_path, 300);
    if (error) throw new Error("Não foi possível abrir comprovante.");
    return { id: row.id, transferId: row.transfer_id, name: row.receipt_name ?? "Comprovante", mime: row.receipt_mime ?? "application/pdf", url: url.signedUrl };
  }));
    await checkPayoutScope(context.supabase, data.implementationId);
    return receipts;
});