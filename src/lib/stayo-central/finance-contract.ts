import { FINANCE_CONTRACT_VERSION } from "../finance-contract-version";

/**
 * Adaptador do contrato financeiro STAYO App → ADM, confirmado no código do App.
 * Entrada: `response.data` de GET /api/v1/finance/receivables/:reservation_id.
 * O demonstrativo legado não contém estes campos; sua ausência nunca confirma conciliação.
 * Marcadores gravados em missing_amounts:
 *  - "gross" | "cleaning" | "platform_fee" | "owner_direct": valor desconhecido ("Não informado").
 *  - "classify:<campo>": valor conhecido, mas precisa de classificação (ex.: zero sem confirmação).
 *  - "payout_pending": repasse direto configurado e ainda não comprovado (não é dívida da STAYO nem quitação).
 *  - "inconsistent": os campos do contrato se contradizem.
 */
export { FINANCE_CONTRACT_VERSION };
const FIELD_MAP = {
  gross: "gross",
  cleaning: "cleaning",
  channel_commission: "platform_fee",
} as const;
export type AdmField = (typeof FIELD_MAP)[keyof typeof FIELD_MAP];

export interface ContractReading {
  values: Partial<Record<AdmField, number | null>>;
  markers: string[];
  payoutStatus: "confirmed" | "pending_confirmation" | "not_applicable" | null;
  ownerShareCalculated: number | null;
  ownerReceivedDirect: number | null;
  inconsistencies: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cents(value: unknown): number | null {
  const amount = isRecord(value) ? value["cents"] : null;
  return typeof amount === "number" && Number.isFinite(amount) && amount >= 0
    ? Math.round(amount)
    : null;
}

export function readFinanceContract(rec: unknown): ContractReading | null {
  if (!isRecord(rec)) return null;
  const {
    field_status: statuses,
    financial_completeness: completeness,
    values: amounts,
    missing_fields,
    direct_payout,
  } = rec;
  if (!isRecord(statuses) || !completeness) return null;
  const markers: string[] = [];
  const inconsistencies: string[] = [];
  const values: ContractReading["values"] = {};
  const missingFields: unknown[] = Array.isArray(missing_fields) ? missing_fields : [];
  for (const [src, adm] of Object.entries(FIELD_MAP)) {
    const status = statuses[src];
    const v = isRecord(amounts) ? cents(amounts[src]) : null;
    if (status === "confirmed_zero") {
      values[adm] = 0;
      if (v !== null && v !== 0) inconsistencies.push(`${src}: zero confirmado com valor ${v}`);
    } else if (status === "known") {
      if (v === null) {
        values[adm] = null;
        markers.push(adm);
        inconsistencies.push(`${src}: conhecido sem valor`);
      } else values[adm] = v;
    } else if (status === "needs_classification") {
      values[adm] = v ?? 0;
      markers.push(`classify:${adm}`);
      if (v === null) markers.push(adm);
    } else {
      values[adm] = null;
      markers.push(adm);
      if (status === undefined) inconsistencies.push(`${src}: sem situação`);
      else if (v !== null) inconsistencies.push(`${src}: desconhecido com valor ${v}`);
    }
    const listed = missingFields.includes(src);
    const flagged = status === "unknown" || status === "needs_classification";
    if (listed !== flagged && status !== undefined)
      inconsistencies.push(`${src}: missing_fields diverge de field_status`);
  }
  const anyPending = Object.values(statuses).some(
    (s) => s === "unknown" || s === "needs_classification",
  );
  // O Core v1.2 calcula o resumo com bruto e comissão. A limpeza zerada
  // pode ser a única pendência mesmo quando o resumo indica "complete".
  // Preserve classify:cleaning para bloquear o fechamento até a confirmação.
  const cleaning = isRecord(amounts) ? amounts["cleaning"] : null;
  const pendingCleaningZero =
    missingFields.length === 1 &&
    missingFields[0] === "cleaning" &&
    statuses["cleaning"] === "needs_classification" &&
    isRecord(cleaning) &&
    cleaning["cents"] === 0 &&
    Object.keys(statuses).length === Object.keys(FIELD_MAP).length &&
    markers.length === 1 &&
    markers[0] === "classify:cleaning";
  if (
    completeness === "complete" &&
    (anyPending || missingFields.length > 0) &&
    !pendingCleaningZero
  )
    inconsistencies.push("completa com campos pendentes");
  if (completeness !== "complete" && !anyPending && missingFields.length === 0)
    inconsistencies.push("incompleta sem campos pendentes");
  if (completeness === "needs_classification" && !markers.some((m) => m.startsWith("classify:")))
    markers.push("classify:gross");

  const dp = isRecord(direct_payout) ? direct_payout : null;
  const status = dp?.["payout_status"];
  const payoutStatus =
    status === "confirmed" || status === "pending_confirmation" || status === "not_applicable"
      ? status
      : null;
  const ownerShareCalculated = cents(dp?.["owner_share_calculated"]);
  let ownerReceivedDirect: number | null = null;
  if (payoutStatus === "confirmed") {
    ownerReceivedDirect = cents(dp?.["owner_received_direct"]);
    if (ownerReceivedDirect === null) {
      inconsistencies.push("pagamento confirmado sem valor recebido");
      markers.push("owner_direct");
    }
    if (dp?.["proven"] === false) inconsistencies.push("confirmado sem comprovação");
  } else if (payoutStatus === "pending_confirmation") {
    // Participação calculada não comprova pagamento.
    markers.push("owner_direct", "payout_pending");
    if (cents(dp?.["owner_received_direct"]) !== null)
      inconsistencies.push("pendente com valor recebido");
  }
  if (
    dp &&
    dp["stayo_liability_recognized"] !== undefined &&
    dp["stayo_liability_recognized"] !== false
  )
    inconsistencies.push("stayo_liability_recognized diferente de false");
  if (inconsistencies.length) markers.push("inconsistent");
  return {
    values,
    markers: [...new Set(markers)],
    payoutStatus,
    ownerShareCalculated,
    ownerReceivedDirect,
    inconsistencies,
  };
}

/** Marcadores que significam valor desconhecido (exibido como "Não informado"). */
export const UNKNOWN_KEYS = ["gross", "cleaning", "platform_fee", "owner_direct"] as const;
export const isUnknown = (missing: string[] | null | undefined, key: string) =>
  !!missing?.includes(key);
export const needsClassification = (missing: string[] | null | undefined) =>
  !!missing?.some((m) => m.startsWith("classify:"));
