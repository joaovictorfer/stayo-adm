import { z } from "zod";
import { isValidCpf } from "../owner-form-validation";

const statementContextSchema = z.object({
  reservation: z.object({ id: z.string().uuid() }),
  property: z.object({ id: z.string().uuid() }),
  titular_guest: z.unknown(),
});

const completeHolderSchema = z.object({
  status: z.literal("resolved"),
  name: z.string().trim().min(1),
  document_visibility: z.literal("sensitive_scope"),
  document_status: z.enum(["valid_cpf", "non_cpf_document"]),
  cpf: z.string().nullable(),
  document: z.string().nullable(),
  identity: z.object({
    version: z.literal(1),
    source: z.enum(["reservation", "primary_guest"]),
    source_id: z.string().uuid(),
  }),
});

export type CoherentIdentity = {
  guest_name: string;
  guest_cpf: string | null;
  guest_document: string | null;
};
export type StatementIdentity =
  { complete: true; values: CoherentIdentity } | { complete: false; reason: string };

const pending = (reason: string): StatementIdentity => ({ complete: false, reason });

/** Aceita o conjunto de uma fonte declarada pelo APP; nunca infere vínculo pelo nome. */
export function readStatementIdentity(
  statement: unknown,
  expected: { reservationId: string; propertyId: string | null },
): StatementIdentity {
  const context = statementContextSchema.safeParse(statement);
  if (
    !context.success ||
    context.data.reservation.id !== expected.reservationId ||
    context.data.property.id !== expected.propertyId
  ) {
    return pending(
      "Identidade pendente: resposta indisponível ou sem vínculo válido com esta reserva e imóvel.",
    );
  }
  const parsed = completeHolderSchema.safeParse(context.data.titular_guest);
  if (!parsed.success) {
    return pending(
      "Identidade pendente: o APP deve fornecer nome e documento completos, com origem v1 e permissão sensível.",
    );
  }
  const holder = parsed.data;
  if (
    holder.identity.source === "reservation" &&
    holder.identity.source_id !== expected.reservationId
  ) {
    return pending("Identidade pendente: a origem informada não corresponde à reserva consultada.");
  }
  if (holder.document_status === "valid_cpf") {
    const cpf = holder.cpf?.trim() ?? "";
    if (!/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(cpf) || !isValidCpf(cpf)) {
      return pending("Identidade pendente: CPF ausente ou inválido na resposta do APP.");
    }
    const digits = cpf.replace(/\D/g, "");
    if (holder.document !== null && holder.document.replace(/\D/g, "") !== digits) {
      return pending("Identidade pendente: campos de documento divergentes na resposta do APP.");
    }
    return {
      complete: true,
      values: { guest_name: holder.name, guest_cpf: digits, guest_document: null },
    };
  }
  const document = holder.document?.trim();
  if (!document || holder.cpf !== null) {
    return pending(
      "Identidade pendente: documento estrangeiro incompleto ou incompatível com o CPF informado.",
    );
  }
  return {
    complete: true,
    values: { guest_name: holder.name, guest_cpf: null, guest_document: document },
  };
}
