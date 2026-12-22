import { z } from "zod";
import { FINANCE_RECEIVABLE_PATH } from "../finance-contract-version";
import { addDaysISO, localISODate, parseCalendarDate } from "../local-date";
import { ownerSessionId } from "../owner-portal-eligibility";
import { readFinanceContract } from "../stayo-central/finance-contract";
import { providerEnvelope } from "../stayo-central/provider-contracts";
import { mapSyncPool } from "../stayo-central/sync-support";
import { connectGuide, reservations } from "./guide.server";
import { projectGuideNights } from "./guide-nights";
import { itemsSchema, monthSchema, type StatementItem } from "./statement-contract";

// Projeção privada da resposta finance-v1.2. Descartar dados pessoais,
// documentos, notas e quaisquer campos livres antes da conferência.
const amount = z.object({
  cents: z.number().int().nonnegative().nullable(),
  currency: z.literal("BRL"),
});
const money = amount.extend({ origin: z.string(), reliability: z.string() });
const detail = providerEnvelope(
  z.object({
    id: ownerSessionId,
    reservation_id: ownerSessionId,
    receivable_id: ownerSessionId,
    property: z.object({ id: ownerSessionId }),
    property_id: ownerSessionId.optional(),
    stay: z.object({ checkin_date: z.string().date(), checkout_date: z.string().date() }),
    channel: z.string().nullable(),
    reservation_status: z.string(),
    financial_status: z.string(),
    stay_nature: z.string().nullable(),
    currency: z.literal("BRL"),
    financial_completeness: z.literal("complete"),
    field_status: z.object({
      gross: z.literal("known"),
      cleaning: z.enum(["known", "confirmed_zero"]),
      channel_commission: z.enum(["known", "confirmed_zero"]),
    }),
    missing_fields: z.array(z.string()).max(0),
    values: z.object({
      gross: amount,
      cleaning: amount,
      channel_commission: amount,
      owner_economic_value: money,
      real_gross: money.optional(),
      real_channel_fee: money.optional(),
    }),
    direct_payout: z.object({
      payout_status: z.enum(["confirmed", "pending_confirmation", "not_applicable"]),
      configured: z.boolean(),
      proven: z.boolean(),
      stayo_liability_recognized: z.literal(false),
      owner_share_calculated: money,
      owner_received_direct: money,
    }),
    differences: z
      .array(
        z.object({
          field: z.enum(["gross", "channel_commission"]),
          basis: z.literal("stored_vs_channel_observation"),
          official_cents: z.number().int().positive(),
          compared_cents: z.literal(0),
          delta_cents: z.number().int().negative(),
        }),
      )
      .max(2),
    alerts: z.array(z.string()),
  }),
);

/** Alternativa para a revisão do super_admin. Nunca completa um balancete do Admin. */
export async function guideEstimates(
  propertyId: string,
  month: string,
  start: string,
  end: string | null,
): Promise<{ items: StatementItem[]; warnings: string[] }> {
  const today = localISODate();
  if (
    !ownerSessionId.safeParse(propertyId).success ||
    !monthSchema.safeParse(month).success ||
    !parseCalendarDate(start) ||
    start > today ||
    month < start.slice(0, 7) ||
    (end !== null && (!parseCalendarDate(end) || end < today || month > end.slice(0, 7)))
  )
    throw Error("Período ou imóvel inválido.");
  const warnings = new Set([
    "Projeção parcial do Guia por entrada. Confira os valores e a mudança de modalidade. Despesas e repasses do Admin não estão incluídos.",
  ]);
  const from = month + "-01";
  const until = addDaysISO(from, 31).slice(0, 7) + "-01";
  const http = connectGuide();
  try {
    const calendar = await reservations(http, propertyId);
    const nights = projectGuideNights(calendar, propertyId, from, until, today, { start, end });
    const stays = calendar.flatMap((row) => {
      const date = row.checkin_date;
      if (
        !date ||
        !date.startsWith(month) ||
        row.is_block ||
        row.status === "cancelled" ||
        date < start ||
        (end && date > end)
      )
        return [];
      const night = nights[date];
      if (!row.id || night?.checkIn !== date || night.checkOut !== row.checkout_date) {
        warnings.add("Há estadias em revisão ou fora da vigência integral. Confira o calendário.");
        return [];
      }
      return [{ id: row.id, date, checkout: row.checkout_date, airbnb: night.origin === "Airbnb" }];
    });
    const results = await mapSyncPool(
      stays,
      async ({ id, date, checkout, airbnb }): Promise<StatementItem[]> => {
        const result = await http.get(FINANCE_RECEIVABLE_PATH + "/" + id, detail, {
          projection: "minimal",
        });
        if (!result.ok) return [];
        const value = result.data.data;
        if (
          value.id !== id ||
          value.reservation_id !== id ||
          value.property.id !== propertyId ||
          (value.property_id !== undefined && value.property_id !== propertyId) ||
          value.stay.checkin_date !== date ||
          value.stay.checkout_date !== checkout ||
          !["confirmed", "in_progress", "finished"].includes(value.reservation_status) ||
          value.financial_status === "cancelled" ||
          value.stay_nature === "courtesy" ||
          value.alerts.some((a) =>
            [
              "CANCELLED_VALUES_PRESERVED",
              "INCONSISTENT_NEGATIVE_GROSS",
              "RECEIVABLE_MISSING",
            ].includes(a),
          )
        )
          return [];
        // O contrato compara inclusive o zero de uma observação sem origem
        // determinada. Admitir somente a estimativa da regra, nunca uma baixa.
        const unobserved = value.differences.length > 0;
        if (unobserved) {
          const fields = new Set(value.differences.map((d) => d.field));
          if (
            fields.size !== value.differences.length ||
            value.financial_status !== "waiting" ||
            value.values.owner_economic_value.origin !== "estimated" ||
            value.values.owner_economic_value.reliability !== "pending_reconciliation" ||
            value.differences.some((d) => {
              const observed =
                d.field === "gross" ? value.values.real_gross : value.values.real_channel_fee;
              return (
                observed?.cents !== 0 ||
                observed.origin !== "indeterminate" ||
                observed.reliability !== "pending_reconciliation" ||
                d.official_cents !== value.values[d.field].cents ||
                d.delta_cents !== -d.official_cents
              );
            })
          )
            return [];
          warnings.add(
            "Há valores do canal sem confirmação. Confira o extrato. As previsões não indicam pagamento.",
          );
        }
        const reading = readFinanceContract(value);
        const direct = value.direct_payout;
        const share = value.values.owner_economic_value;
        const net = reading?.ownerShareCalculated;
        if (
          !reading ||
          !net ||
          net !== share.cents ||
          net > (reading.values.gross ?? 0) ||
          !["real", "estimated", "manual", "evidence"].includes(share.origin) ||
          !["confirmed", "pending_reconciliation"].includes(share.reliability) ||
          direct.owner_share_calculated.origin !== share.origin ||
          direct.owner_share_calculated.reliability !== share.reliability ||
          reading.markers.some((m) => m !== "owner_direct" && m !== "payout_pending")
        )
          return [];
        const received = reading.ownerReceivedDirect;
        if (
          !unobserved &&
          airbnb &&
          value.channel?.toLowerCase() === "airbnb" &&
          date <= today &&
          direct.configured &&
          direct.proven &&
          reading.payoutStatus === "confirmed" &&
          received &&
          direct.owner_received_direct.reliability === "confirmed" &&
          ["real", "evidence"].includes(direct.owner_received_direct.origin)
        ) {
          warnings.add(
            "A data do recebimento Airbnb referencia o check-in. Confira a data do crédito no extrato.",
          );
          if (received !== net)
            warnings.add("A parcela calculada difere do crédito Airbnb. Concilie a diferença.");
          return [
            {
              id: crypto.randomUUID(),
              kind: "earning",
              amount: received,
              date,
              label: "Ganho direto via Airbnb",
            },
            {
              id: crypto.randomUUID(),
              kind: "airbnb",
              amount: received,
              date,
              label: "Recebido via Airbnb pela estadia",
            },
          ];
        }
        // Só a parcela explícita do Guia. Nunca deduzir uma taxa nem concluir
        // quem recebeu com base no canal, na configuração ou na data de entrada.
        if (direct.configured || reading.payoutStatus !== "not_applicable")
          warnings.add(
            "Concilie os recebimentos diretos com o extrato da plataforma antes de fechar o mês.",
          );
        return [
          {
            id: crypto.randomUUID(),
            kind: "forecast",
            amount: net,
            date,
            label: "Previsão de hospedagem pelo Guia",
          },
        ];
      },
    );
    const items = results.flat();
    if (!stays.length || results.some((rows) => !rows.length))
      warnings.add(
        "Cobertura incompleta. Confira as reservas e os recebíveis sem projeção válida no Guia.",
      );
    if (localISODate() !== today || !itemsSchema.safeParse(items).success)
      throw Error("Atualize a consulta.");
    return { items: items.sort((a, b) => a.date.localeCompare(b.date)), warnings: [...warnings] };
  } catch {
    return {
      items: [],
      warnings: [
        "Guia indisponível ou divergente. Confira o calendário e os recebíveis antes de fechar.",
      ],
    };
  }
}
