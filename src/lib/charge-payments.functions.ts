import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader, getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";
import { hashToken } from "./api/token-hash";
import { chargeItemSchema } from "./charge-contract";
import { amountFor, buildOrder, payerSchema } from "./charge-payments";

const tokenSchema = z
  .string()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);
const snapshotSchema = z.object({
  id: z.string(),
  code: z.string(),
  items: z.array(chargeItemSchema).min(1),
});
const confirmationError =
  "Não foi possível confirmar a cobrança. Consulte novamente antes de pagar.";
export type PaymentView = {
  method: "pix" | "card";
  amountCents: number;
  status: string;
  qrCode: string | null;
  qrCodeUrl: string | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
} | null;

async function loadContext(token: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const tokenHash = await hashToken(token);
  const { data: charge, error } = await supabaseAdmin
    .from("stayo_charges")
    .select(
      "id,revision,snapshot,state,expires_at,revoked_at,paid_at,paid_method,paid_amount_cents",
    )
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (error) throw new Error(confirmationError);
  if (
    !charge ||
    charge.state !== "open" ||
    charge.revoked_at ||
    !charge.expires_at ||
    !(Date.parse(charge.expires_at) > Date.now())
  )
    throw new Error("Link indisponível.");
  const snap = snapshotSchema.safeParse(charge.snapshot);
  if (!snap.success || snap.data.id !== charge.id) throw new Error(confirmationError);
  return { db: supabaseAdmin, charge, tokenHash, snap: snap.data };
}
type ChargeDb = Awaited<ReturnType<typeof loadContext>>["db"];

// A confirmação do pedido pode ter sido gravada antes de uma falha na baixa.
async function confirmedPayment(db: ChargeDb, chargeId: string) {
  const { data, error } = await db
    .from("stayo_charge_payments")
    .select("id")
    .eq("charge_id", chargeId)
    .eq("status", "paid")
    .maybeSingle();
  if (error) throw new Error(confirmationError);
  return data;
}

async function updateAttempt(
  db: ChargeDb,
  payment: Tables<"stayo_charge_payments">,
  status: "paid" | "failed" | "canceled",
) {
  if (!payment.provider_order_id) throw new Error(confirmationError);
  const { data, error } = await db
    .from("stayo_charge_payments")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", payment.id)
    .eq("charge_id", payment.charge_id)
    .eq("provider_order_id", payment.provider_order_id)
    .eq("amount_cents", payment.amount_cents)
    .eq("method", payment.method)
    .eq("status", "pending")
    .select("id,status")
    .single();
  if (error || data?.id !== payment.id || data.status !== status)
    throw new Error(confirmationError);
}
async function pagarmeKey(db: Awaited<ReturnType<typeof loadContext>>["db"]) {
  const secret = process.env["STAYO_CREDENTIAL_ENCRYPTION_KEY"];
  const { data } = await db
    .from("pagarme_settings_vault")
    .select("encrypted_key")
    .eq("id", "sandbox")
    .maybeSingle();
  if (!secret || !data) {
    const env = process.env["PAGARME_SECRET_KEY"];
    if (env?.startsWith("sk_")) return env;
    throw new Error("Pagamento indisponível no momento.");
  }
  const { decryptCredential } = await import("./pagarme-settings/vault.server");
  return decryptCredential(data.encrypted_key, secret);
}
// As respostas da Pagar.me também contêm dados do pagador. Retenha só a projeção usada aqui.
const providerOrder = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  amount: z.number().int().nullish(),
  metadata: z.object({ stayo_charge_id: z.string().nullish() }).nullish(),
  charges: z
    .array(
      z.object({
        paid_amount: z.number().int().nullish(),
        last_transaction: z
          .object({
            status: z.string().nullish(),
            qr_code: z.string().nullish(),
            qr_code_url: z.string().nullish(),
            expires_at: z.string().nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
  checkouts: z
    .array(
      z.object({
        payment_url: z.string().nullish(),
        expires_at: z.string().nullish(),
      }),
    )
    .nullish(),
});

async function pagarme(key: string, path: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetch(`https://api.pagar.me/core/v5${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Basic ${btoa(`${key}:`)}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : null,
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    console.error("pagarme fetch", path.split("/")[1]);
    throw new Error("Não foi possível falar com a Pagar.me. Tente novamente em instantes.");
  }
  const order = providerOrder.safeParse(await r.json().catch(() => null));
  if (!r.ok || !order.success) {
    console.error("pagarme", path.split("/")[1], r.status);
    throw new Error("A Pagar.me não aceitou o pedido. Confira os dados e tente novamente.");
  }
  return order.data;
}
function view(p: Tables<"stayo_charge_payments"> | undefined): PaymentView {
  if (!p) return null;
  if (p.method !== "pix" && p.method !== "card") {
    throw new Error("Forma de pagamento indisponível.");
  }
  return {
    method: p.method,
    amountCents: p.amount_cents,
    status: p.status,
    qrCode: p.qr_code,
    qrCodeUrl: p.qr_code_url,
    checkoutUrl: p.checkout_url,
    expiresAt: p.expires_at,
  };
}

export const startChargePayment = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({ token: tokenSchema, method: z.enum(["pix", "card"]), payer: payerSchema })
      .parse(input),
  )
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { db, charge, snap } = await loadContext(data.token);
    if (charge.paid_at) throw new Error("Esta cobrança já foi paga.");
    if (await confirmedPayment(db, charge.id)) throw new Error(confirmationError);
    const amount = amountFor(snap.items, data.method);
    const { data: existing, error: lookupError } = await db
      .from("stayo_charge_payments")
      .select("*")
      .eq("charge_id", charge.id)
      .eq("method", data.method)
      .eq("status", "pending")
      .gt("expires_at", new Date(Date.now() + 120000).toISOString())
      .eq("amount_cents", amount)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lookupError) throw new Error(confirmationError);
    if (existing) return view(existing);
    const key = await pagarmeKey(db);
    const origin = new URL(getRequest().url).origin;
    const order = await pagarme(
      key,
      "/orders",
      buildOrder({
        code: snap.code,
        method: data.method,
        amount,
        payer: data.payer,
        chargeId: charge.id,
        successUrl: `${origin}/cobranca/${data.token}`,
      }),
    );
    if (order.amount !== amount && data.method === "pix")
      throw new Error("Valor divergente; pagamento não iniciado.");
    const tx = order.charges?.[0]?.last_transaction;
    const row = {
      charge_id: charge.id,
      method: data.method,
      amount_cents: amount,
      provider_order_id: order.id,
      status: order.status === "failed" || tx?.status === "failed" ? "failed" : "pending",
      qr_code: tx?.qr_code ?? null,
      qr_code_url: tx?.qr_code_url ?? null,
      checkout_url: order.checkouts?.[0]?.payment_url ?? null,
      expires_at:
        tx?.expires_at ??
        order.checkouts?.[0]?.expires_at ??
        new Date(Date.now() + 3600000).toISOString(),
    };
    const { data: saved, error } = await db
      .from("stayo_charge_payments")
      .insert(row)
      .select("*")
      .single();
    if (error) throw new Error("Não foi possível registrar o pagamento.");
    if (row.status === "failed")
      throw new Error("A Pagar.me recusou a criação do pagamento. Confira os dados.");
    return view(saved);
  });

/** Confirma pagamento consultando a Pagar.me pela API autenticada; retorno do navegador não é comprovante. */
export const checkChargePayment = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ token: tokenSchema }).parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { db, charge, tokenHash, snap } = await loadContext(data.token);
    if (charge.paid_at) return { paid: true, payment: null as PaymentView };
    // Uma só leitura evita perder a tentativa se outra sessão mudar seu status.
    // "paid" vem antes de "pending", inclusive para pedidos mais antigos.
    const { data: pending, error } = await db
      .from("stayo_charge_payments")
      .select("*")
      .eq("charge_id", charge.id)
      .in("status", ["paid", "pending"])
      .order("status", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(5);
    if (error || pending?.[1]?.status === "paid") throw new Error(confirmationError);
    if (!pending?.length) return { paid: false, payment: null as PaymentView };
    const key = await pagarmeKey(db);
    let active: PaymentView = null;
    for (const p of pending) {
      if (
        p.charge_id !== charge.id ||
        !p.provider_order_id ||
        (p.method !== "pix" && p.method !== "card") ||
        p.amount_cents !== amountFor(snap.items, p.method)
      )
        throw new Error(confirmationError);
      const order = await pagarme(key, `/orders/${encodeURIComponent(p.provider_order_id)}`);
      if (
        order.id !== p.provider_order_id ||
        (order.amount != null && order.amount !== p.amount_cents) ||
        (p.status === "paid" && order.status !== "paid")
      )
        throw new Error(confirmationError);
      if (order.status === "paid") {
        if (
          order.metadata?.stayo_charge_id !== charge.id ||
          order.charges?.[0]?.paid_amount !== p.amount_cents
        )
          throw new Error(confirmationError);
        if (p.status !== "paid") await updateAttempt(db, p, "paid");
        const now = new Date().toISOString();
        const { data: paid, error: writeError } = await db
          .from("stayo_charges")
          .update({
            paid_at: now,
            paid_method: p.method,
            paid_amount_cents: p.amount_cents,
          })
          .eq("id", charge.id)
          .eq("revision", charge.revision)
          .eq("token_hash", tokenHash)
          .eq("state", "open")
          .is("revoked_at", null)
          .gt("expires_at", now)
          .is("paid_at", null)
          .select("id,paid_at,paid_method,paid_amount_cents")
          .maybeSingle();
        if (writeError) throw new Error(confirmationError);
        // Outra consulta pode ter concluído a mesma baixa enquanto a Pagar.me respondia.
        const result = paid ?? (await loadContext(data.token)).charge;
        if (
          result.id !== charge.id ||
          !result.paid_at ||
          result.paid_method !== p.method ||
          result.paid_amount_cents !== p.amount_cents
        )
          throw new Error(confirmationError);
        return { paid: true, payment: null as PaymentView };
      }
      if (order.status === "canceled" || order.status === "failed")
        await updateAttempt(db, p, order.status);
      else active ??= view(p);
    }
    return { paid: false, payment: active };
  });
