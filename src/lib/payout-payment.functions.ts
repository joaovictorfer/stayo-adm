import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { propertyLabel } from "@/lib/property-label";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildPayoutPix, payoutPixReference, receiptMime, receiptLimit } from "./payout-pix";
import type { PayoutPaymentRequest } from "@/types/core";
import { validateReceiptDocument } from "./pdf/payout-receipt-pdf";
import { payoutFee } from "./payout-statement";
import {
  assertPayoutPaymentReady,
  payoutPaymentStatement,
  type PayoutPaymentContext,
} from "./payout-payment-readiness";

/** A versão arquivada pode bloquear um Pix. Nunca fornece o valor ou os dados do beneficiário. */
async function assertArchivedClosing(
  supabase: SupabaseClient<Database>,
  implementationId: string,
  month: string,
  owner: string,
  core: string | null,
  balance: number,
) {
  const { readRevision } = await import("./payout-archive.server");
  const saved = await readRevision(supabase, implementationId, month).catch(() => {
    throw new Error("Não foi possível consultar a versão do fechamento. Pix bloqueado.");
  });
  if (saved === null) return;
  const { archiveSchema, sourceFor } = await import("./payout-month-document.server");
  const { calculateClosing, sourceSchema } = await import("./payout-month-document");
  const parsed = archiveSchema.safeParse(saved.payload);
  const invalid = new Error(
    "A versão do fechamento diverge do financeiro. Confira o mês antes do Pix.",
  );
  if (!parsed.success) throw invalid;
  const { action, report, source, form, at, versions } = parsed.data;
  if (action !== "close" || !report || report.preliminary)
    throw new Error("Conclua a conferência e feche o mês antes de usar o Pix.");
  if (
    source.implementationId !== implementationId ||
    source.month !== month ||
    source.owner !== owner ||
    source.core !== core ||
    report.month !== month ||
    report.property !== source.property ||
    report.closedAt !== at ||
    report.version !== saved.revision ||
    versions.at(-1) !== saved.revision ||
    report.balance !== balance
  )
    throw invalid;
  try {
    const result = calculateClosing(source, form);
    if (
      result.adjusted ||
      result.errors.length ||
      result.blockers.length ||
      result.warnings.length ||
      result.balance !== balance ||
      report.expenses !== result.expenses ||
      report.transfers !== result.transfers ||
      JSON.stringify(report.lines) !== JSON.stringify(result.lines)
    )
      throw invalid;
    const current = await sourceFor(supabase, { implementationId, month });
    // A solicitação já existe durante a baixa. Apenas seu indicador pode divergir.
    const fresh = sourceSchema.parse({ ...current.source, pixOpen: false });
    if (JSON.stringify(source) !== JSON.stringify(fresh)) throw invalid;
  } catch {
    throw invalid;
  }
}

async function assertServerPayoutReady(
  supabase: SupabaseClient<Database>,
  implementationId: string,
  competence: string,
) {
  const { data: raw, error } = await supabase.rpc("admin_payout_context", {
    p_implementation_id: implementationId,
    p_competence: competence,
  });
  const data = raw as unknown as PayoutPaymentContext;
  if (error || !data) throw new Error("Não foi possível validar o fechamento atual.");
  const statement = assertPayoutPaymentReady(competence, data);
  // 0087 substitutes 20 when the contract is missing. Read the actual value separately.
  const conditions = await supabase
    .from("implementation_contract_conditions")
    .select("administration_fee")
    .eq("implementation_id", implementationId)
    .maybeSingle();
  if (conditions.error) throw new Error("Não foi possível confirmar a taxa de administração.");
  const fee = payoutFee(conditions.data?.administration_fee);
  const checked = assertPayoutPaymentReady(competence, { ...data, fee });
  // 0087 ignores per-stay fee, manual exclusion and fee-netted markers.
  const rpcBasis = payoutPaymentStatement(competence, {
    ...data,
    reservations: data.reservations.map((r) => ({ ...r, notes: null })),
  });
  if (
    (fee !== null && fee !== payoutFee(data.fee)) ||
    checked.balance !== statement.balance ||
    (data.closing_version !== 2 && checked.balance !== rpcBasis.balance)
  ) {
    throw new Error(
      "O valor do Pix diverge do fechamento. Confira a taxa e as exceções por reserva.",
    );
  }
  const link = await supabase
    .from("implementation_projects")
    .select("id,nickname,unit,condominium_name,core_property_id,owner_id,status")
    .eq("id", implementationId)
    .single();
  if (link.error || !link.data?.owner_id || link.data.status !== "ativo")
    throw new Error("Confira a ativação e o titular do imóvel.");
  const { checkPayoutLink, gate } = await import("./stayo-central/sync.server");
  await checkPayoutLink(await gate({ supabase }), link.data);
  // A conferência da tela pode estar desatualizada, inclusive entre o preparo e a baixa.
  const { readMonthlyAudit } = await import("./stayo-central/payout-audit.server");
  const audit = await readMonthlyAudit(supabase, competence).catch(() => {
    throw new Error("Não foi possível conferir o mês no ADM e no Guia. Tente novamente.");
  });
  const matches = audit.filter((item) => item.implementationId === implementationId);
  if (matches.length !== 1 || matches[0]?.state !== "ready")
    throw new Error("Confira as pendências deste imóvel no fechamento do mês antes de continuar.");
  if (matches[0].balance !== checked.balance)
    throw new Error("O saldo diverge da conferência do mês. Atualize o fechamento.");
  await assertArchivedClosing(
    supabase,
    implementationId,
    competence,
    link.data.owner_id,
    link.data.core_property_id,
    checked.balance,
  );
  return { balance: checked.balance, fee };
}

const selection = z.object({
  implementationId: z.string().uuid(),
  competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
export const preparePayoutPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => selection.parse(input))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store");
    const verified = await assertServerPayoutReady(
      context.supabase,
      data.implementationId,
      data.competence,
    );
    const { data: row, error } = await context.supabase.rpc("admin_prepare_payout", {
      p_implementation_id: data.implementationId,
      p_competence: data.competence,
    });
    if (error) throw new Error(error.message);
    const request = row as unknown as PayoutPaymentRequest & { snapshot: PayoutPaymentContext };
    if (
      !request?.snapshot?.recipient ||
      request.implementation_id !== data.implementationId ||
      request.competence !== data.competence ||
      Number(request.amount_cents) !== verified.balance ||
      (verified.fee !== null && payoutFee(request.snapshot.fee) !== verified.fee) ||
      assertPayoutPaymentReady(data.competence, { ...request.snapshot, fee: verified.fee })
        .balance !== verified.balance
    ) {
      throw new Error(
        "O fechamento mudou durante a preparação. Confira o relatório antes de gerar o Pix.",
      );
    }
    const { data: property, error: propertyError } = await context.supabase
      .from("implementation_projects")
      .select("code,condominium_name,unit,nickname")
      .eq("id", request.implementation_id)
      .single();
    if (propertyError || !property)
      throw new Error("Não foi possível identificar o imóvel do repasse.");
    const reference = {
      property: propertyLabel(property),
      unit: property.unit || property.code,
      competence: request.competence,
    };
    const code = buildPayoutPix(
      request.snapshot.recipient,
      Number(request.amount_cents),
      request.id,
      reference,
    );
    const safeRequest: PayoutPaymentRequest = {
      id: request.id,
      implementation_id: request.implementation_id,
      competence: request.competence,
      amount_cents: request.amount_cents,
      expires_at: request.expires_at,
      snapshot: { recipient: request.snapshot.recipient },
    };
    return {
      request: safeRequest,
      code,
      identification: payoutPixReference(request.id, reference),
    };
  });
export const finalizePayoutPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: FormData) => {
    if (!(input instanceof FormData)) throw new Error("Comprovante obrigatório.");
    const file = input.get("file");
    if (!(file instanceof File) || !file.size || file.size > receiptLimit)
      throw new Error("Envie comprovante de até 10 MB.");
    return {
      ...z
        .object({
          requestId: z.string().uuid(),
          amount: z.coerce.number().int().positive(),
          paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          confirmed: z.literal("true"),
        })
        .parse(Object.fromEntries(input)),
      file,
    };
  })
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { data: allowed } = await context.supabase.rpc("has_admin_role", {
      roles: ["super_admin", "admin", "finance"],
    });
    if (allowed !== true) throw new Error("Acesso financeiro restrito.");
    const { data: request, error } = await context.supabase
      .from("payout_payment_requests")
      .select("id,implementation_id,competence,transfer_id,created_by,amount_cents")
      .eq("id", data.requestId)
      .single();
    if (error || !request || request.created_by !== context.userId)
      throw new Error("Repasse indisponível.");
    if (request.transfer_id) return { transferId: request.transfer_id };
    const verified = await assertServerPayoutReady(
      context.supabase,
      request.implementation_id,
      request.competence,
    );
    if (Number(request.amount_cents) !== verified.balance || data.amount > verified.balance)
      throw new Error("O valor do Pix diverge do fechamento atual.");
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const mime = receiptMime(bytes);
    try {
      await validateReceiptDocument(bytes, mime);
    } catch {
      throw new Error("Comprovante corrompido ou protegido. Envie PDF, JPG ou PNG legível.");
    }
    const path = `${request.implementation_id}/${request.id}/receipt`;
    // Privileged storage writes are confined to validated financial evidence; reads remain user-scoped.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bucket = supabaseAdmin.storage.from("payout-receipts");
    const { error: uploadError } = await bucket.upload(path, bytes, {
      contentType: mime,
      upsert: false,
    });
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
      await bucket.remove([path]);
      throw new Error(saveError.message);
    }
    return { transferId };
  });
export const listPayoutReceipts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => selection.parse(input))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { data: allowed } = await context.supabase.rpc("has_admin_role", {
      roles: ["super_admin", "admin", "finance"],
    });
    if (allowed !== true) throw new Error("Acesso financeiro restrito.");
    const { data: rows, error } = await context.supabase
      .from("payout_payment_requests")
      .select("id,transfer_id,receipt_path,receipt_name,receipt_mime")
      .eq("implementation_id", data.implementationId)
      .eq("competence", data.competence)
      .not("transfer_id", "is", null)
      .order("created_at");
    if (error) throw new Error("Não foi possível consultar comprovantes.");
    return Promise.all(
      rows.map(async (row) => {
        if (!row.receipt_path) throw new Error("Comprovante ausente.");
        const { data: url, error } = await context.supabase.storage
          .from("payout-receipts")
          .createSignedUrl(row.receipt_path, 300);
        if (error) throw new Error("Não foi possível abrir comprovante.");
        return {
          id: row.id,
          transferId: row.transfer_id,
          name: row.receipt_name ?? "Comprovante",
          mime: row.receipt_mime ?? "application/pdf",
          url: url.signedUrl,
        };
      }),
    );
  });
