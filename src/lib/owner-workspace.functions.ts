import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from "@tanstack/react-start/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import type { Database } from "@/integrations/supabase/types";
import {
  assertNotUnderReview,
  isUnderReview,
  isReviewError,
  readExternalScope,
  readFinancialScope,
  REVIEW_MESSAGE,
  type ReviewScope,
} from "./c1-review";
import type { OwnerWorkspaceSnapshot } from '@/types/core';
import { ownerMonthProjection, publicChannel, publicReservationCode } from "./owner-workspace";
import type { PayoutPdfReservation } from './pdf/payout-pdf';

// The proposal is not installed in the live catalogue. Keep the versioned
// declarations local and never fall back to a legacy RPC on schema mismatch.
type WorkspaceClient = {
  rpc(
    name:
      | "owner_workspace_for_account_v12"
      | "owner_workspace_resolve_v12"
      | "admin_publish_owner_workspace_v12",
    params: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
};
const workspaceClient = (client: { rpc: unknown }) => client as WorkspaceClient;

const idInput = z.object({ implementationId: z.string().uuid() });
const tokenInput = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) });
async function hash(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

function inReview(scope: ReviewScope, snapshot: OwnerWorkspaceSnapshot) {
  return (
    isUnderReview(scope, { implementationId: snapshot.implementationId }) ||
    snapshot.months.some((month) =>
      month.reservations.some((row) => isUnderReview(scope, { reservationId: row.id })),
    )
  );
}

async function requirePublisher(s: SupabaseClient<Database>) {
  const role = await s.rpc('has_admin_role', { roles: ['super_admin', 'admin', 'operations', 'finance'] });
  if (role.error || role.data !== true) throw new Error('Acesso negado');
}

async function buildWorkspace(
  s: SupabaseClient<Database>,
  data: { implementationId: string },
): Promise<OwnerWorkspaceSnapshot> {
  const project = await s
    .from("implementation_projects")
    .select("id,code,nickname,condominium_name,unit,owner_id,operational_status,core_property_id")
    .eq("id", data.implementationId)
    .single();
  if (project.error || !project.data.owner_id) throw new Error('Vincule o proprietário antes de publicar');
  assertNotUnderReview(await readFinancialScope(s), {
    implementationId: project.data.id,
    corePropertyId: project.data.core_property_id,
  });
  async function pages<T>(query: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
    const result: T[] = [];
    for (let a = 0; ; a += 500) { const r = await query(a, a + 499); if (r.error) throw new Error('Não foi possível preparar todos os registros'); result.push(...(r.data ?? [])); if ((r.data?.length ?? 0) < 500) break; }
    return result;
  }
  const [rows, expenses, transfers, conditions, updates, inspections, steps, cases] = await Promise.all([
      pages((a, b) =>
        s
          .from("payout_reservations")
          .select(
            "id,reservation_code,channel,checkin_date,checkout_date,payout_flow,gross_cents,cleaning_cents,platform_fee_cents,owner_direct_cents,missing_amounts",
          )
          .eq("implementation_id", data.implementationId)
          .order("id")
          .range(a, b),
      ),
    pages((a,b) => s.from('property_expenses').select('occurred_on,amount_cents,charged_to_owner').eq('implementation_id', data.implementationId).order('id').range(a,b)),
    pages((a,b) => s.from('payout_transfers').select('competence,amount_cents').eq('implementation_id', data.implementationId).order('id').range(a,b)),
    s.from('implementation_contract_conditions').select('administration_fee').eq('implementation_id', data.implementationId).maybeSingle(),
    pages((a,b) => s.from('implementation_timeline_updates').select('id,title,event_date,kind').eq('implementation_id', data.implementationId).eq('owner_visible', true).order('id').range(a,b)),
    pages((a,b) => s.from('implementation_inspections').select('id,type,status,scheduled_for,completed_at').eq('implementation_id', data.implementationId).eq('owner_visible', true).order('id').range(a,b)),
    pages((a,b) => s.from('implementation_timeline_steps').select('id,title,status,done_at').eq('implementation_id', data.implementationId).not('done_at','is',null).order('id').range(a,b)),
    pages((a,b) => s.from('property_history_cases').select('id,title,category').eq('implementation_id', data.implementationId).in('category',['compra','vistoria','manutencao','higienizacao']).order('id').range(a,b)),
  ]);
  const caseEvents=cases.length ? await pages((a,b)=>s.from('property_history_events').select('id,case_id,status,occurred_at,revision').in('case_id',cases.map(c=>c.id)).order('id').range(a,b)) : [];
  const currentEvents=new Map<string,typeof caseEvents[number]>();
  for(const e of caseEvents) if(e.revision>(currentEvents.get(e.case_id)?.revision??-1)) currentEvents.set(e.case_id,e);
  if (conditions.error) throw new Error('Não foi possível conferir as condições');
  const fee = Number(conditions.data?.administration_fee ?? 20);
  const months = [...new Set([...rows.map(r => r.checkin_date.slice(0,7)), ...expenses.map(e => e.occurred_on.slice(0,7)), ...transfers.map(t => t.competence)])].sort().reverse();
  const p = project.data;
  // The shared PDF engine accepts identity fields. Supply no guest information.
  const financialRows = rows.map((row) => ({
    ...row,
    payout_flow: row.payout_flow as PayoutPdfReservation["payout_flow"],
    guest_name: "",
    guest_cpf: null,
  }));
  const scope = await readFinancialScope(s);
  assertNotUnderReview(scope, { implementationId: p.id, corePropertyId: p.core_property_id });
  for (const row of rows) assertNotUnderReview(scope, { reservationId: row.id });
  return { implementationId: p.id, propertyName: p.nickname || [p.condominium_name,p.unit].filter(Boolean).join(' ') || p.code, code: p.code, situation: p.operational_status, publishedAt: new Date().toISOString(), fee,
    months: months.map((m) => ownerMonthProjection(m, fee, financialRows, expenses, transfers)),
    history: [...updates.map(u => ({ id: u.id, title: u.title, date: u.event_date, category: 'Atualização', status: 'registrado' })),
      ...inspections.map(i => ({ id: i.id, title: `Vistoria · ${i.type}`, date: i.completed_at ?? i.scheduled_for ?? '', category: 'Vistoria', status: i.status })),
      ...steps.map(t=>({id:t.id,title:t.title,date:t.done_at??'',category:'Implantação',status:t.status})),
      ...cases.flatMap(c=>{const e=currentEvents.get(c.id);return e?[{id:e.id,title:c.title,date:e.occurred_at,category:({compra:'Compra',vistoria:'Vistoria',manutencao:'Manutenção',higienizacao:'Higienização'} as Record<string,string>)[c.category]??c.category,status:e.status}]:[]})
    ].filter(e => e.date).sort((a,b) => b.date.localeCompare(a.date)),
  };
}

export const prepareOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    await requirePublisher(context.supabase);
    return buildWorkspace(context.supabase, data);
  });

// Strip unrecognized legacy reservation fields on the server, before returning to a browser.
const reservationSchema = z.object({
  id: z.string().uuid(),
  code: z.string().transform(publicReservationCode),
  channel: z.string().transform(publicChannel),
  checkin: z.string().date(),
  checkout: z.string().date(),
  total: z.number().nullable(),
  stayo: z.number().nullable(),
  owner: z.number().nullable(),
  directReceipt: z.number().nullable(),
  directConfirmed: z.boolean(),
});
const snapshotSchema = z
  .object({
    implementationId: z.string().uuid(),
    propertyName: z.string(),
    code: z.string(),
    situation: z.string(),
    publishedAt: z.string().datetime(),
    fee: z.number().min(0).max(100),
    months: z.array(
      z
        .object({
          competence: z.string(),
          reservations: z.array(reservationSchema),
          total: z.number().nullable(),
          ownerTotal: z.number().nullable(),
          airbnbReceived: z.number().nullable(),
          expenses: z.number(),
          transferred: z.number(),
          closingAmount: z.number().nullable(),
          balance: z.number().nullable(),
        })
        .strict(),
    ),
    history: z.array(
      z
        .object({
          id: z.string(),
          title: z.string(),
          date: z.string(),
          category: z.string(),
          status: z.string(),
        })
        .strict(),
    ),
  })
  .strict();

// Keep free-form event titles available in the internal review only.
function publicSnapshot(value: unknown) {
  const snapshot = snapshotSchema.parse(value);
  const history = snapshot.history.map(({ id, date, category, status }) => {
    const label = ["Vistoria", "Implantação", "Compra", "Manutenção", "Higienização"].includes(
      category,
    )
      ? category
      : "Atualização";
    const publicStatus = [
      "concluido",
      "completed",
      "aberta",
      "em_andamento",
      "scheduled",
      "agendada",
      "in_progress",
      "aguardando_entrega",
      "parcial",
      "recebido",
      "pendencia",
      "cancelado",
      "cancelled",
      "registrado",
    ].includes(status)
      ? status
      : "registrado";
    return {
      id: z.string().uuid().parse(id),
      date: z.string().date().parse(date.slice(0, 10)),
      category: label,
      title: label,
      status: publicStatus,
    };
  });
  return {
    ...snapshot,
    propertyName: "Imóvel",
    code: /^IMP-[0-9]{1,9}$/.test(snapshot.code) ? snapshot.code : "Imóvel",
    situation: "operacao",
    history,
  };
}

export const publishOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ snapshot: snapshotSchema }))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    await requirePublisher(context.supabase);
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const digest = await hash(token);
    const scope = await readFinancialScope(context.supabase);
    if (inReview(scope, data.snapshot)) throw new Error(REVIEW_MESSAGE);
    // An old preview must never reintroduce another project's rows, even while inactive.
    const current = await buildWorkspace(context.supabase, data.snapshot);
    const selected = new Set(data.snapshot.history.map((item) => item.id));
    const checked = snapshotSchema.parse({
      ...current,
      publishedAt: data.snapshot.publishedAt,
      history: current.history.filter((item) => selected.has(item.id)),
    });
    if (JSON.stringify(checked) !== JSON.stringify(snapshotSchema.parse(data.snapshot))) {
      throw new Error("Os dados da ficha mudaram. Atualize e confira a prévia antes de publicar.");
    }
    const snapshot = publicSnapshot(checked);
    const r = await workspaceClient(context.supabase).rpc("admin_publish_owner_workspace_v12", {
      p_implementation_id: snapshot.implementationId,
      p_hash: digest,
      p_snapshot: snapshot,
    });
    if (r.error || typeof r.data !== "string")
      throw new Error(
        isReviewError(r.error) ? REVIEW_MESSAGE : "Não foi possível publicar o portal.",
      );
    return { id: r.data, token };
  });

export const listOwnerWorkspaceLinks = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(idInput).handler(async ({ data, context }) => {
  const r = await context.supabase.from('owner_workspace_links').select('id,created_at,expires_at,revoked_at').eq('implementation_id', data.implementationId).order('created_at', { ascending: false });
  if (r.error) throw new Error('Acesso negado'); return r.data;
});
export const revokeOwnerWorkspace = createServerFn({ method:'POST' }).middleware([requireSupabaseAuth]).inputValidator(z.object({ id:z.string().uuid() })).handler(async ({ data,context }) => {
  const r = await context.supabase.rpc('admin_revoke_owner_workspace', { p_id:data.id }); if(r.error) throw new Error('Não foi possível revogar');
});

export const readOwnerWorkspace = createServerFn({ method: "POST" })
  .inputValidator(tokenInput.extend({ linkVersion: z.literal(12).optional() }))
  .handler(async ({ data }): Promise<{ authenticationRequired: true } | null> => {
    setResponseHeader("Cache-Control", "private, no-store");
    // A cached client expects a whole statement. It already handles NULL as unavailable.
    if (data.linkVersion !== 12) return null;
    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) throw new Error("Portal indisponível");
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const headers = new Headers(init?.headers);
          if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`)
            headers.delete("Authorization");
          headers.set("apikey", key);
          return fetch(input, { ...init, headers });
        },
      },
    });
    const r = await workspaceClient(client).rpc("owner_workspace_resolve_v12", {
      p_hash: await hash(data.token),
    });
    if (r.error) throw new Error("Não foi possível conferir o acesso ao portal.");
    if (r.data === null) return null;
    const result = z
      .object({ authenticationRequired: z.literal(true) })
      .strict()
      .safeParse(r.data);
    if (!result.success) throw new Error("Não foi possível conferir o acesso ao portal.");
    return result.data;
  });

export const revealOwnerGuestCpf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(tokenInput.extend({ reservationId: z.string().uuid() }))
  .handler(async () => {
    // Compatibility endpoint for an old client. Do not read a reservation or call the document RPC.
    setResponseHeader("Cache-Control", "private, no-store");
    return null;
  });

export const readAccountOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<OwnerWorkspaceSnapshot | null> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const account = await context.supabase
      .from("owner_portal_accounts")
      .select("role")
      .eq("id", context.userId)
      .maybeSingle();
    if (account.error) throw new Error("Não foi possível conferir a conta.");
    if (!account.data || !["titular", "coproprietario"].includes(account.data.role)) return null;
    const r = await workspaceClient(context.supabase).rpc("owner_workspace_for_account_v12", {
      p_implementation_id: data.implementationId,
    });
    if (r.error) throw new Error("Não foi possível consultar o portal publicado");
    if (r.data === null) return null;
    let snapshot: OwnerWorkspaceSnapshot;
    try {
      snapshot = publicSnapshot(r.data);
    } catch {
      throw new Error("Não foi possível validar o demonstrativo publicado.");
    }
    if (snapshot.implementationId !== data.implementationId) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return inReview(await readExternalScope(supabaseAdmin), snapshot) ? null : snapshot;
  });
