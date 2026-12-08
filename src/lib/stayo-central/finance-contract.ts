/**
 * Adaptador do contrato financeiro STAYO App → ADM `finance-v1.2.0-2026-12-08` (prévia, ainda não publicado no App).
 * Puro e tolerante: sem os campos novos devolve null e a sincronização segue o caminho legado,
 * então versão antiga, campo ausente ou falha nunca apagam valores anteriores.
 * Marcadores gravados em missing_amounts:
 *  - "gross" | "cleaning" | "platform_fee" | "owner_direct": valor desconhecido ("Não informado").
 *  - "classify:<campo>": valor conhecido, mas precisa de classificação (ex.: zero sem confirmação).
 *  - "payout_pending": repasse direto configurado e ainda não comprovado (não é dívida da STAYO nem quitação).
 *  - "inconsistent": os campos do contrato se contradizem.
 */
export const FINANCE_CONTRACT_VERSION = "finance-v1.2.0-2026-12-08";
type FieldStatus = "known" | "unknown" | "confirmed_zero" | "needs_classification";
const FIELD_MAP = { gross: "gross", cleaning: "cleaning", channel_commission: "platform_fee" } as const;
export type AdmField = (typeof FIELD_MAP)[keyof typeof FIELD_MAP];

export interface ContractReading {
  values: Partial<Record<AdmField, number | null>>;
  markers: string[];
  payoutStatus: "confirmed" | "pending_confirmation" | "not_applicable" | null;
  ownerShareCalculated: number | null;
  ownerReceivedDirect: number | null;
  inconsistencies: string[];
}

const c = (m: any): number | null => (typeof m?.cents === "number" && Number.isFinite(m.cents) && m.cents >= 0 ? Math.round(m.cents) : null);

/** Localiza o recebível v1.2 dentro do demonstrativo (sem presumir o caminho final em produção). */
export function findReceivable(statementData: any): any | null {
  for (const cand of [statementData?.receivable, statementData?.finance?.receivable, statementData?.finance, statementData]) {
    if (cand && typeof cand === "object" && (cand.field_status || cand.financial_completeness)) return cand;
  }
  return null;
}

export function readFinanceContract(rec: any): ContractReading | null {
  if (!rec || typeof rec !== "object" || !rec.field_status || !rec.financial_completeness) return null;
  const markers: string[] = [];
  const inconsistencies: string[] = [];
  const values: ContractReading["values"] = {};
  const missingFields: string[] = Array.isArray(rec.missing_fields) ? rec.missing_fields : [];
  for (const [src, adm] of Object.entries(FIELD_MAP) as [keyof typeof FIELD_MAP, AdmField][]) {
    const status: FieldStatus | undefined = rec.field_status?.[src];
    const v = c(rec.values?.[src]);
    if (status === "confirmed_zero") {
      values[adm] = 0;
      if (v !== null && v !== 0) inconsistencies.push(`${src}: zero confirmado com valor ${v}`);
    } else if (status === "known") {
      if (v === null) { values[adm] = null; markers.push(adm); inconsistencies.push(`${src}: conhecido sem valor`); }
      else values[adm] = v;
    } else if (status === "needs_classification") {
      values[adm] = v ?? 0;
      markers.push(`classify:${adm}`);
      if (v === null) markers.push(adm);
    } else {
      values[adm] = null; markers.push(adm);
      if (status === undefined) inconsistencies.push(`${src}: sem situação`);
      else if (v !== null) inconsistencies.push(`${src}: desconhecido com valor ${v}`);
    }
    const listed = missingFields.includes(src);
    const flagged = status === "unknown" || status === "needs_classification";
    if (listed !== flagged && status !== undefined) inconsistencies.push(`${src}: missing_fields diverge de field_status`);
  }
  const anyPending = Object.values(rec.field_status ?? {}).some((s) => s === "unknown" || s === "needs_classification");
  if (rec.financial_completeness === "complete" && (anyPending || missingFields.length > 0)) inconsistencies.push("completa com campos pendentes");
  if (rec.financial_completeness !== "complete" && !anyPending && missingFields.length === 0) inconsistencies.push("incompleta sem campos pendentes");
  if (rec.financial_completeness === "needs_classification" && !markers.some((m) => m.startsWith("classify:"))) markers.push("classify:gross");

  const dp = rec.direct_payout ?? null;
  const payoutStatus = dp?.payout_status ?? null;
  const ownerShareCalculated = c(dp?.owner_share_calculated);
  let ownerReceivedDirect: number | null = null;
  if (payoutStatus === "confirmed") {
    ownerReceivedDirect = c(dp?.owner_received_direct);
    if (ownerReceivedDirect === null) { inconsistencies.push("pagamento confirmado sem valor recebido"); markers.push("owner_direct"); }
    if (dp?.proven === false) inconsistencies.push("confirmado sem comprovação");
  } else if (payoutStatus === "pending_confirmation") {
    // Participação calculada não comprova pagamento.
    markers.push("owner_direct", "payout_pending");
    if (c(dp?.owner_received_direct) !== null) inconsistencies.push("pendente com valor recebido");
  }
  if (dp && dp.stayo_liability_recognized !== undefined && dp.stayo_liability_recognized !== false) inconsistencies.push("stayo_liability_recognized diferente de false");
  if (inconsistencies.length) markers.push("inconsistent");
  return { values, markers: [...new Set(markers)], payoutStatus, ownerShareCalculated, ownerReceivedDirect, inconsistencies };
}

/** Marcadores que significam valor desconhecido (exibido como "Não informado"). */
export const UNKNOWN_KEYS = ["gross", "cleaning", "platform_fee", "owner_direct"] as const;
export const isUnknown = (missing: string[] | null | undefined, key: string) => !!missing?.includes(key);
export const needsClassification = (missing: string[] | null | undefined) => !!missing?.some((m) => m.startsWith("classify:"));
