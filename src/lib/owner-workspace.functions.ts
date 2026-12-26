import { createServerFn } from "@tanstack/react-start";
import type { Database } from "@/integrations/supabase/types";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { OwnerWorkspaceSnapshot } from "@/types/core";
import { payoutFee } from "./payout-statement";
import { ownerMonthProjection } from "./owner-workspace";
import type { PayoutPdfReservation } from "./pdf/payout-pdf";

const idInput = z.object({ implementationId: z.string().uuid() });
const tokenInput = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) });
async function hash(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

// 0084 restricts payout_transfers more tightly than the owner links in 0098.
// A role-filtered empty result must never certify a balance as unpaid.
async function requireReportAccess(db: SupabaseClient<Database>) {
  const { data, error } = await db.rpc("has_admin_role", {
    roles: ["super_admin", "admin", "finance"],
  });
  if (error || data !== true)
    throw new Error("Este relatório exige um perfil com acesso aos repasses.");
}

export const prepareOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<OwnerWorkspaceSnapshot> => {
    const s = context.supabase;
    await requireReportAccess(s);
    const project = await s
      .from("implementation_projects")
      .select("id,code,nickname,condominium_name,unit,owner_id,operational_status")
      .eq("id", data.implementationId)
      .single();
    if (project.error || !project.data.owner_id)
      throw new Error("Vincule o proprietário antes de publicar");
    async function pages<T>(
      query: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
    ): Promise<T[]> {
      const result: T[] = [];
      for (let a = 0; ; a += 500) {
        const r = await query(a, a + 499);
        if (r.error) throw new Error("Não foi possível preparar todos os registros");
        result.push(...(r.data ?? []));
        if ((r.data?.length ?? 0) < 500) break;
      }
      return result;
    }
    const [rows, expenses, transfers, conditions, updates, inspections, steps, cases] =
      await Promise.all([
        pages((a, b) =>
          (s as SupabaseClient)
            .from("payout_statement_rows")
            .select(
              "id,reservation_code,channel,guest_name,closing_kind,checkin_date,checkout_date,payout_flow,gross_cents,cleaning_cents,platform_fee_cents,owner_direct_cents,missing_amounts,notes,central_reservation_id",
            )
            .eq("implementation_id", data.implementationId)
            .order("id")
            .range(a, b),
        ),
        pages((a, b) =>
          s
            .from("property_expenses")
            .select("occurred_on,amount_cents,charged_to_owner")
            .eq("implementation_id", data.implementationId)
            .order("id")
            .range(a, b),
        ),
        pages((a, b) =>
          s
            .from("payout_transfers")
            .select("competence,amount_cents")
            .eq("implementation_id", data.implementationId)
            .order("id")
            .range(a, b),
        ),
        s
          .from("implementation_contract_conditions")
          .select("administration_fee")
          .eq("implementation_id", data.implementationId)
          .maybeSingle(),
        pages((a, b) =>
          s
            .from("implementation_timeline_updates")
            .select("id,title,event_date,kind")
            .eq("implementation_id", data.implementationId)
            .eq("owner_visible", true)
            .order("id")
            .range(a, b),
        ),
        pages((a, b) =>
          s
            .from("implementation_inspections")
            .select("id,type,status,scheduled_for,completed_at")
            .eq("implementation_id", data.implementationId)
            .eq("owner_visible", true)
            .order("id")
            .range(a, b),
        ),
        pages((a, b) =>
          s
            .from("implementation_timeline_steps")
            .select("id,title,status,done_at")
            .eq("implementation_id", data.implementationId)
            .not("done_at", "is", null)
            .order("id")
            .range(a, b),
        ),
        pages((a, b) =>
          s
            .from("property_history_cases")
            .select("id,title,category")
            .eq("implementation_id", data.implementationId)
            .in("category", ["compra", "vistoria", "manutencao", "higienizacao"])
            .order("id")
            .range(a, b),
        ),
      ]);
    const caseEvents = cases.length
      ? await pages((a, b) =>
          s
            .from("property_history_events")
            .select("id,case_id,status,occurred_at,revision")
            .in(
              "case_id",
              cases.map((c) => c.id),
            )
            .order("id")
            .range(a, b),
        )
      : [];
    const currentEvents = new Map<string, (typeof caseEvents)[number]>();
    for (const e of caseEvents)
      if (e.revision > (currentEvents.get(e.case_id)?.revision ?? -1))
        currentEvents.set(e.case_id, e);
    if (conditions.error) throw new Error("Não foi possível conferir as condições");
    const fee = payoutFee(conditions.data?.administration_fee);
    if (fee === null)
      throw new Error(
        "Confirme a taxa de administração antes de preparar o relatório do proprietário.",
      );
    const months = [
      ...new Set([
        ...rows.map((r) => r.checkin_date.slice(0, 7)),
        ...expenses.map((e) => e.occurred_on.slice(0, 7)),
        ...transfers.map((t) => t.competence),
      ]),
    ]
      .sort()
      .reverse();
    const p = project.data;
    return {
      implementationId: p.id,
      propertyName: p.nickname || [p.condominium_name, p.unit].filter(Boolean).join(" ") || p.code,
      code: p.code,
      situation: p.operational_status,
      publishedAt: new Date().toISOString(),
      fee,
      months: months.map((m) =>
        ownerMonthProjection(
          m,
          fee,
          rows.map((row) => ({
            ...row,
            // The snapshot identifier must never double as a guest document lookup key.
            id: crypto.randomUUID(),
            missing_amounts:
              !row.guest_name?.trim() || /^h[óo]spede stays$/i.test(row.guest_name.trim())
                ? [...new Set([...(row.missing_amounts ?? []), "identity_pending"])]
                : row.missing_amounts,
            guest_name:
              row.closing_kind && row.closing_kind !== "note"
                ? "Lançamento financeiro"
                : "Hospedagem",
            guest_cpf: null,
          })) as (PayoutPdfReservation & { id: string })[],
          expenses,
          transfers,
        ),
      ),
      history: [
        ...updates.map((u) => ({
          id: u.id,
          title: u.title,
          date: u.event_date,
          category: "Atualização",
          status: "registrado",
        })),
        ...inspections.map((i) => ({
          id: i.id,
          title: `Vistoria · ${i.type}`,
          date: i.completed_at ?? i.scheduled_for ?? "",
          category: "Vistoria",
          status: i.status,
        })),
        ...steps.map((t) => ({
          id: t.id,
          title: t.title,
          date: t.done_at ?? "",
          category: "Implantação",
          status: t.status,
        })),
        ...cases.flatMap((c) => {
          const e = currentEvents.get(c.id);
          return e
            ? [
                {
                  id: e.id,
                  title: c.title,
                  date: e.occurred_at,
                  category:
                    (
                      {
                        compra: "Compra",
                        vistoria: "Vistoria",
                        manutencao: "Manutenção",
                        higienizacao: "Higienização",
                      } as Record<string, string>
                    )[c.category] ?? c.category,
                  status: e.status,
                },
              ]
            : [];
        }),
      ]
        .filter((e) => e.date)
        .sort((a, b) => b.date.localeCompare(a.date)),
    };
  });

const reservationSchema = z
  .object({
    id: z.string().uuid(),
    code: z.string(),
    channel: z.string(),
    guestName: z.string(),
    cpfMasked: z.string().nullable(),
    identityPending: z.boolean().optional(),
    checkin: z.string(),
    checkout: z.string(),
    total: z.number().nullable(),
    stayo: z.number().nullable(),
    owner: z.number().nullable(),
    directReceipt: z.number().nullable(),
    directConfirmed: z.boolean(),
  })
  .strict();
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

export const publishOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ snapshot: snapshotSchema }))
  .handler(async ({ data, context }) => {
    await requireReportAccess(context.supabase);
    // Reject unmasked documents even if an administrative caller bypasses the review UI.
    if (
      data.snapshot.months.some((m) =>
        m.reservations.some((r) => r.cpfMasked && !r.cpfMasked.includes("•")),
      )
    )
      throw new Error("Documento deve permanecer protegido");
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const r = await context.supabase.rpc("admin_publish_owner_workspace", {
      p_implementation_id: data.snapshot.implementationId,
      p_hash: await hash(token),
      p_snapshot: {
        ...data.snapshot,
        months: data.snapshot.months.map((m) => ({
          ...m,
          reservations: m.reservations.map((r) => ({
            ...r,
            id: crypto.randomUUID(),
            cpfMasked: null,
            guestName: r.guestName === "Lançamento financeiro" ? r.guestName : "Hospedagem",
          })),
        })),
      },
    });
    if (r.error) throw new Error(r.error.message);
    return { id: r.data, token };
  });

export const listOwnerWorkspaceLinks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }) => {
    const r = await context.supabase
      .from("owner_workspace_links")
      .select("id,created_at,expires_at,revoked_at")
      .eq("implementation_id", data.implementationId)
      .order("created_at", { ascending: false });
    if (r.error) throw new Error("Acesso negado");
    return r.data;
  });
export const revokeOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const r = await context.supabase.rpc("admin_revoke_owner_workspace", { p_id: data.id });
    if (r.error) throw new Error("Não foi possível revogar");
  });

export const readOwnerWorkspace = createServerFn({ method: "POST" })
  .inputValidator(tokenInput)
  .handler(
    async ({ data }): Promise<(OwnerWorkspaceSnapshot & { coverUrl: string | null }) | null> => {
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
      const r = await client.rpc("owner_workspace_resolve", { p_hash: await hash(data.token) });
      if (r.error) throw new Error("Não foi possível abrir o portal");
      if (!r.data) return null;
      const snapshot = snapshotSchema.parse(r.data);
      // Privileged storage signing is allowed only after the dedicated capability was verified.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const cover = await supabaseAdmin.rpc("implementation_effective_cover", {
        p_implementation_id: snapshot.implementationId,
      });
      const path = (cover.data as { path?: string } | null)?.path;
      const signed = path
        ? await supabaseAdmin.storage.from("implementation-covers").createSignedUrl(path, 600)
        : null;
      return { ...snapshot, coverUrl: signed?.data?.signedUrl ?? null };
    },
  );

export const revealOwnerGuestCpf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(tokenInput.extend({ reservationId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const r = await context.supabase.rpc("owner_workspace_guest_document", {
      p_hash: await hash(data.token),
      p_reservation_id: data.reservationId,
    });
    if (r.error) throw new Error("Entre com a conta autorizada deste imóvel para consultar o CPF");
    return typeof r.data === "string"
      ? r.data.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
      : null;
  });

export const readAccountOwnerWorkspace = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(idInput)
  .handler(async ({ data, context }): Promise<OwnerWorkspaceSnapshot | null> => {
    const account = await context.supabase
      .from("owner_portal_accounts")
      .select("role")
      .eq("id", context.userId)
      .maybeSingle();
    if (account.error || !account.data || account.data.role === "representante_legal") return null;
    const r = await context.supabase.rpc("owner_workspace_for_account", {
      p_implementation_id: data.implementationId,
    });
    if (r.error) throw new Error("Não foi possível consultar o portal publicado");
    return r.data ? snapshotSchema.parse(r.data) : null;
  });
