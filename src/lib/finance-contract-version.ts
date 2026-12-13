/** Versão confirmada no código-fonte do STAYO APP (commit 96b2f299). */
export const FINANCE_CONTRACT_VERSION = "finance-v1.2.0-2026-12-08";
export const FINANCE_RECEIVABLE_PATH = "/finance/receivables" as const;
const MARKER = `[finance-contract:${FINANCE_CONTRACT_VERSION}]`;

type FinanceSource = { notes?: string | null; finance_contract_version?: string | null };

/** Sem migração: o marcador convive com observações existentes e identifica a última leitura v1.2. */
export function hasCurrentFinanceContract(row: FinanceSource | null | undefined) {
  return (
    row?.finance_contract_version === FINANCE_CONTRACT_VERSION || !!row?.notes?.includes(MARKER)
  );
}

export function writeFinanceContractMarker(notes: string | null | undefined, current: boolean) {
  const clean = (notes ?? "").replace(MARKER, "").trim();
  return current ? [clean, MARKER].filter(Boolean).join("\n") : clean || null;
}
