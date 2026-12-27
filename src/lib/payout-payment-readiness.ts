import {
  computeStatement,
  payoutFee,
  type StatementExpense,
  type StatementReservation,
  type StatementTransfer,
} from "./payout-statement";

export interface PayoutPaymentContext {
  closing_version?: number;
  fee: number | string | null;
  reservations: StatementReservation[];
  expenses: StatementExpense[];
  transfers: StatementTransfer[];
}

/** Uma única apuração para tela, lembrete, preparação e confirmação do Pix. */
export function payoutPaymentStatement(competence: string, context: PayoutPaymentContext) {
  return computeStatement(
    competence,
    payoutFee(context.fee),
    context.reservations ?? [],
    context.expenses ?? [],
    context.transfers ?? [],
  );
}

export function assertPayoutPaymentReady(competence: string, context: PayoutPaymentContext) {
  if (![context.reservations, context.expenses, context.transfers].every(Array.isArray))
    throw new Error("Fechamento incompleto: não foi possível conferir todos os lançamentos.");
  const statement = payoutPaymentStatement(competence, context);
  if (!statement.complete)
    throw new Error(
      "Fechamento incompleto: confira os valores não informados antes de preparar o Pix.",
    );
  if (statement.legacyCount > 0)
    throw new Error("A integração anterior ainda não foi conciliada pela versão financeira v1.2.");
  if (statement.unavailableCount)
    throw new Error(
      "Fechamento preliminar: confira os recebíveis indisponíveis e as reservas canceladas ou bloqueadas antes de preparar o Pix.",
    );
  if (statement.missingFeeCount)
    throw new Error(
      "Fechamento preliminar: confirme a taxa de administração antes de preparar o Pix.",
    );
  if (!statement.isFinalBalance)
    throw new Error(
      "Fechamento preliminar: confirme pagamentos diretos e resolva classificações ou inconsistências antes do Pix.",
    );
  if (!Number.isSafeInteger(statement.balance) || statement.balance <= 0)
    throw new Error("Não há saldo a repassar.");
  return statement;
}
