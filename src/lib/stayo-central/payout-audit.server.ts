import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { readPortfolioPages } from "../api/portfolio-pages";
import { auditPortfolio, type FlowRecord } from "../payout-audit";
import { reconcilePayoutCatalog } from "../payout-catalog";
import { gate, listAll, missingPayoutTable } from "./sync.server";
import { mapSyncPool, validateReservationList } from "./sync-support";

// Types for the incremental finance-only relation, without broadening the generated client.
type Snapshot = { id: string; updated_at: string }[];
type FlowSchema = {
  public: {
    Tables: {
      payout_flow_confirmations: {
        Row: FlowRecord;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      admin_record_payout_receipt: {
        Args: {
          _implementation_id: string;
          _competence: string;
          _reservation_id: string;
          _updated_at: string;
          _revision: number;
          _amount_cents: number;
          _confirm_cents: number;
          _reason: string;
        };
        Returns: number;
      };
      admin_confirm_payout_flow: {
        Args: {
          _implementation_id: string;
          _competence: string;
          _snapshot: Snapshot;
          _reason: string;
        };
        Returns: number;
      };
    };
  };
};
const flowDb = (client: SupabaseClient<Database>) =>
  client as unknown as SupabaseClient<FlowSchema>;

const fields =
  "id,updated_at,implementation_id,central_reservation_id,reservation_code,channel,checkin_date,checkout_date,gross_cents,cleaning_cents,platform_fee_cents,owner_direct_cents,manual_amounts,payout_flow,notes,missing_amounts";
const cents = z.number().int().safe().nonnegative();
const storedRow = z.object({
  id: z.string().uuid(),
  updated_at: z.string().datetime({ offset: true }),
  implementation_id: z.string().uuid(),
  central_reservation_id: z.string().uuid().nullable(),
  reservation_code: z.string().nullable(),
  channel: z.string(),
  checkin_date: z.string().date(),
  checkout_date: z.string().date(),
  gross_cents: cents,
  cleaning_cents: cents,
  platform_fee_cents: cents,
  owner_direct_cents: cents,
  manual_amounts: z.array(z.string()),
  payout_flow: z.enum(["stayo", "platform_auto"]),
  notes: z.string().nullable(),
  missing_amounts: z.array(z.string()),
});
const originalRow = storedRow.extend({
  closing_revision: z.number().int().nullable(),
  guest_name: z.string(),
  closing_kind: z.enum(["extension", "extra", "cancellation", "no_show", "note"]).nullable(),
  closing_source: z.string().uuid().nullable(),
});
const receiptColumns = {
  closing_received_cents: cents.nullable(),
  closing_receipt_revision: z.number().int().nonnegative().nullable(),
  closing_receipt_stale: z.boolean().nullable(),
};
const statementRow = originalRow.extend(receiptColumns);
const originalFields = `${fields},closing_kind,closing_source,guest_name,closing_revision`;
const statementFields = `${originalFields},closing_received_cents,closing_receipt_revision,closing_receipt_stale`;

function missingReceiptColumn(error: unknown) {
  const parsed = z.object({ code: z.string(), message: z.string() }).safeParse(error);
  if (!parsed.success) return false;
  const { code, message } = parsed.data;
  return Object.keys(receiptColumns).some(
    (column) =>
      (code === "42703" && message === `column payout_statement_rows.${column} does not exist`) ||
      (code === "PGRST204" &&
        message ===
          `Could not find the '${column}' column of 'payout_statement_rows' in the schema cache`),
  );
}

// A lista do mês é única para a carteira. Conferir cada imóvel antes de usar a lista
// evita confundir uma transferência entre unidades com uma reserva nova.
function monthlyBookings(raw: unknown[], month: string) {
  const groups = new Map<string, unknown[]>();
  const source = z.object({ property_id: z.string().uuid() });
  for (const item of raw) {
    const { property_id } = source.parse(item);
    const group = groups.get(property_id) ?? [];
    group.push(item);
    groups.set(property_id, group);
  }
  return [...groups].flatMap(([propertyId, group]) => {
    validateReservationList(group, propertyId);
    return group.map((r) => {
      if (r.checkin_date.slice(0, 7) !== month) throw new Error("Reserva fora da competência.");
      return {
        id: r.id,
        property_id: r.property_id,
        checkin_date: r.checkin_date,
        checkout_date: r.checkout_date,
        status: r.status,
        is_block: r.is_block,
        reservation_code: r.reservation_code ?? r.external_reservation_id ?? null,
        channel: r.channel ?? null,
      };
    });
  });
}

export async function readMonthlyAudit(supabase: SupabaseClient<Database>, month: string) {
  const http = await gate({ supabase });
  const from = z.string().date().parse(`${month}-01`);
  const last = new Date(`${from}T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  const to = last.toISOString().slice(0, 10);
  let legacyRows = false;
  const [
    projects,
    properties,
    reservations,
    finance,
    local,
    rows,
    expenses,
    transfers,
    conditions,
    accounts,
    confirmations,
  ] = await Promise.all([
    readPortfolioPages((start, end) =>
      supabase
        .from("implementation_projects")
        .select(
          "id,code,nickname,condominium_name,unit,tower,owner_id,status,operational_status,core_property_id",
          { count: "exact" },
        )
        .not("core_property_id", "is", null)
        .order("id")
        .range(start, end),
    ),
    listAll(http, "properties"),
    listAll(http, "reservations", { checkin_from: from, checkin_to: to }),
    listAll(http, "receivables", { from, to, date_basis: "checkin", projection: "minimal" }),
    readPortfolioPages((start, end) =>
      supabase
        .from("payout_reservations")
        .select(fields, { count: "exact" })
        .gte("checkin_date", from)
        .lte("checkin_date", to)
        .order("id")
        .range(start, end),
    ),
    readPortfolioPages(async (start, end) => {
      const page = (columns: typeof originalFields | typeof statementFields) =>
        supabase
          .from("payout_statement_rows")
          .select(columns, { count: "exact" })
          .gte("checkin_date", from)
          .lte("checkin_date", to)
          .order("id")
          .range(start, end);
      let result = await page(legacyRows ? originalFields : statementFields);
      if (start === 0 && missingReceiptColumn(result.error)) {
        legacyRows = true;
        result = await page(originalFields);
      }
      const { data, count, error } = result;
      const schema = legacyRows ? originalRow : statementRow;
      return { data: data && schema.array().parse(data), count, error };
    }),
    readPortfolioPages((start, end) =>
      supabase
        .from("property_expenses")
        .select("id,implementation_id,occurred_on,amount_cents,charged_to_owner", {
          count: "exact",
        })
        .gte("occurred_on", from)
        .lte("occurred_on", to)
        .order("id")
        .range(start, end),
    ),
    readPortfolioPages((start, end) =>
      supabase
        .from("payout_transfers")
        .select("id,implementation_id,competence,amount_cents", { count: "exact" })
        .eq("competence", month)
        .order("id")
        .range(start, end),
    ),
    readPortfolioPages((start, end) =>
      supabase
        .from("implementation_contract_conditions")
        .select("id:implementation_id,implementation_id,administration_fee,payout_mode", {
          count: "exact",
        })
        .order("implementation_id")
        .range(start, end),
    ),
    // A conta é única pela ficha. Só a existência dos campos entra na conferência.
    readPortfolioPages((start, end) =>
      supabase
        .from("owner_payout_accounts")
        .select("id:implementation_id", { count: "exact" })
        .not("pix_type", "is", null)
        .not("pix_key", "is", null)
        .neq("pix_type", "")
        .neq("pix_key", "")
        .order("implementation_id")
        .range(start, end),
    ),
    readPortfolioPages((start, end) =>
      flowDb(supabase)
        .from("payout_flow_confirmations")
        .select(
          "id,implementation_id,competence,reservation_id,reservation_updated_at,owner_id,core_property_id",
          { count: "exact" },
        )
        .eq("competence", month)
        .order("id")
        .range(start, end),
    ).catch((error: unknown) => {
      if (missingPayoutTable(error, "payout_flow_confirmations")) return null;
      throw error;
    }),
  ]);
  const catalog = reconcilePayoutCatalog(projects, properties);
  const bookings = monthlyBookings(reservations, month);
  const known = new Set(local.map((r) => r.central_reservation_id));
  const missing = bookings.filter((r) => !known.has(r.id)).map((r) => r.id);
  // Busca apenas IDs que podem ter mudado de mês. Limita o tamanho da URL do PostgREST.
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 60) chunks.push(missing.slice(i, i + 60));
  const previous = await mapSyncPool(chunks, (ids) =>
    readPortfolioPages((start, end) =>
      supabase
        .from("payout_reservations")
        .select(fields, { count: "exact" })
        .in("central_reservation_id", ids)
        .order("id")
        .range(start, end),
    ),
  );
  const stored = storedRow.array().parse([...local, ...previous.flat()]);
  const linked = stored.flatMap((r) =>
    r.central_reservation_id ? [r.central_reservation_id] : [],
  );
  if (
    new Set(stored.map((r) => r.id)).size !== stored.length ||
    new Set(linked).size !== linked.length ||
    previous.some((batch) => batch.some((r) => r.checkin_date.startsWith(month)))
  ) {
    throw new Error("As reservas mudaram durante a leitura. Confira o mês novamente.");
  }
  const legacyReceipts = legacyRows || confirmations === null;
  const audits = auditPortfolio({
    month,
    projects: catalog.ready,
    bookings,
    finance,
    stored,
    rows,
    expenses,
    transfers,
    conditions,
    confirmations: confirmations ?? [],
    accountIds: accounts.map((a) => a.id),
  });
  return audits.map((audit) => {
    if (!legacyReceipts) return { ...audit, legacyReceipts };
    // A projeção anterior permite a conferência, mas não comprova que o
    // proprietário recebeu ou que o pagamento deste mês foi autorizado.
    return {
      ...audit,
      legacyReceipts,
      state: audit.state === "ready" ? ("review" as const) : audit.state,
      reportReady: false,
      receipts: [],
      toConfirm: [],
      issues:
        audit.state === "empty"
          ? audit.issues
          : [...audit.issues, "Histórico de recebimentos indisponível. Pix bloqueado."],
    };
  });
}

export async function confirmMonthlyFlow(
  supabase: SupabaseClient<Database>,
  input: { month: string; implementationId: string; snapshot: Snapshot; reason: string },
) {
  const current = (await readMonthlyAudit(supabase, input.month)).find(
    (a) => a.implementationId === input.implementationId,
  );
  const requested = new Map(input.snapshot.map((r) => [r.id, r.updated_at]));
  if (
    !current?.toConfirm.length ||
    requested.size !== input.snapshot.length ||
    !input.snapshot.every((r) =>
      current.toConfirm.some((v) => r.id === v.id && r.updated_at === v.updated_at),
    )
  )
    throw new Error("Seleção desatualizada.");
  const { error, data } = await flowDb(supabase).rpc("admin_confirm_payout_flow", {
    _implementation_id: input.implementationId,
    _competence: input.month,
    _snapshot: input.snapshot,
    _reason: input.reason,
  });
  if (error || data !== input.snapshot.length)
    throw new Error("Releia o fechamento e confira a seleção.");
  return data;
}

export type ReceiptInput = {
  month: string;
  implementationId: string;
  id: string;
  updated_at: string;
  revision: number;
  amount: number;
  confirmation: number;
  reason: string;
  limit: number;
};
export function canRecordReceipt(
  current: Awaited<ReturnType<typeof readMonthlyAudit>>[number] | undefined,
  input: ReceiptInput,
) {
  return (
    !!current &&
    current.implementationId === input.implementationId &&
    current.state !== "paid" &&
    Number.isSafeInteger(input.amount) &&
    input.amount >= 0 &&
    input.amount === input.confirmation &&
    input.amount <= input.limit &&
    current.receipts.some(
      (r) =>
        r.id === input.id &&
        r.updated_at === input.updated_at &&
        r.revision === input.revision &&
        r.limit === input.limit &&
        (r.allowCredit || input.amount === 0),
    )
  );
}

export async function recordReceipt(supabase: SupabaseClient<Database>, input: ReceiptInput) {
  const current = (await readMonthlyAudit(supabase, input.month)).find(
    (a) => a.implementationId === input.implementationId,
  );
  if (!canRecordReceipt(current, input))
    throw new Error("A reserva mudou ou há valores a conferir.");
  const { data, error } = await flowDb(supabase).rpc("admin_record_payout_receipt", {
    _implementation_id: input.implementationId,
    _competence: input.month,
    _reservation_id: input.id,
    _updated_at: input.updated_at,
    _revision: input.revision,
    _amount_cents: input.amount,
    _confirm_cents: input.confirmation,
    _reason: input.reason,
  });
  if (error || data !== input.revision + 1) throw new Error("A revisão não foi confirmada.");
  return data;
}
