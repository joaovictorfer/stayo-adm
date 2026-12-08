import { computeStatement, type StatementExpense, type StatementReservation, type StatementTransfer } from "./payout-statement";

export interface PayoutPaymentContext {
  fee: number | string;
  reservations: StatementReservation[];
  expenses: StatementExpense[];
  transfers: StatementTransfer[];
}

/** Uma única apuração para tela, lembrete, preparação e confirmação do Pix. */
export function payoutPaymentStatement(competence: string, context: PayoutPaymentContext) {
  return computeStatement(competence, Number(context.fee ?? 20), context.reservations ?? [], context.expenses ?? [], context.transfers ?? []);
}

export function assertPayoutPaymentReady(competence: string, context: PayoutPaymentContext) {
  const statement = payoutPaymentStatement(competence, context);
  if (!statement.complete) throw new Error("Fechamento incompleto: confira os valores não informados antes de preparar o Pix.");
  if (statement.legacyCount > 0) throw new Error("A integração anterior ainda não foi conciliada pela versão financeira v1.2.");
  if (!statement.isFinalBalance) throw new Error("Fechamento preliminar: confirme pagamentos diretos e resolva classificações ou inconsistências antes do Pix.");
  if (statement.balance <= 0) throw new Error("Não há saldo a repassar.");
  return statement;
}
