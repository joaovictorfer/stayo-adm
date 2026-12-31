import { z } from "zod";
import { isValidCpf } from "../owner-form-validation";

const statementContextSchema = z.object({
  reservation: z.object({
    id: z.string().uuid(),
    checkin_date: z.string().date().optional(),
    checkout_date: z.string().date().optional(),
    reservation_status: z.string().optional(),
  }),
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
  document_type: z.string().nullable().optional(),
  identity: z.object({
    version: z.literal(1),
    source: z.enum(["reservation", "primary_guest"]),
    source_id: z.string().uuid(),
    approved_checkin: z.boolean().optional(),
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

const cpfFormat = /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/;
const documentKey = (value: string) =>
  value
    .trim()
    .replace(/[.\s/-]/g, "")
    .toUpperCase();
const foreignTypes = new Set([
  "dni",
  "passaporte",
  "passport",
  "documento_estrangeiro",
  "rne_rnm",
  "rne",
  "rnm",
  "crnm",
]);
const reviewMessages = new Map([
  [
    "document_conflict",
    "Documentos divergentes na reserva e no Web Check-in. Confira o titular no Guia.",
  ],
  ["missing_primary", "Web Check-in aprovado sem titular. Defina o principal no Guia."],
  ["multiple_primaries", "Há mais de um principal. Confira o Web Check-in no Guia."],
  ["awaiting_approval", "Aguarde a aprovação do Web Check-in e atualize a reserva."],
  ["inactive_reservation", "Reserva inativa no Guia. Atualize novamente."],
  ["primary_review", "Revise o hóspede principal no Guia antes de atualizar."],
]);
const diagnostic = z.object({
  document_visibility: z.literal("sensitive_scope"),
  document_status: z.string().nullable(),
  identity: z.object({ version: z.literal(1), reason: z.string().optional() }),
});

type ExpectedIdentity = {
  reservationId: string;
  propertyId: string | null;
  checkinStatus?: string | null | undefined;
  stay?: { checkin_date: string; checkout_date: string; status: string };
  stored?: Pick<CoherentIdentity, "guest_cpf" | "guest_document"> | undefined;
};

/** Aceita o conjunto de uma fonte declarada pelo APP; nunca infere vínculo pelo nome. */
export function readStatementIdentity(
  statement: unknown,
  expected: ExpectedIdentity,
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
  const { reservation } = context.data;
  if (
    reservation.reservation_status === "cancelled" ||
    (expected.stay &&
      ((reservation.checkin_date !== undefined &&
        reservation.checkin_date !== expected.stay.checkin_date) ||
        (reservation.checkout_date !== undefined &&
          reservation.checkout_date !== expected.stay.checkout_date) ||
        (reservation.reservation_status !== undefined &&
          reservation.reservation_status !== expected.stay.status)))
  )
    return pending(
      "Identidade pendente: datas ou situação da reserva mudaram. Atualize novamente.",
    );
  const parsed = completeHolderSchema.safeParse(context.data.titular_guest);
  if (!parsed.success) {
    const info = diagnostic.safeParse(context.data.titular_guest);
    if (info.success) {
      const reason = reviewMessages.get(info.data.identity.reason ?? "");
      if (reason) return pending("Identidade pendente: " + reason);
      if (info.data.document_status === "invalid_cpf")
        return pending("Identidade pendente: confira o CPF do titular no Guia.");
      if (info.data.document_status === "missing")
        return pending("Identidade pendente: documento ausente ou incompleto no Guia.");
    }
    return pending(
      "Identidade pendente: o APP deve fornecer nome e documento completos, com origem v1 e permissão sensível.",
    );
  }
  const holder = parsed.data;
  if (
    !/\p{L}/u.test(holder.name) ||
    /^(?:h[oó]spede(?: stays)?|guest|convidado|acompanhante|sem nome|a informar|n[aã]o informado|titular|visitante)[\s\d.º°-]*$/i.test(
      holder.name,
    )
  )
    return pending("Identidade pendente: confira o nome do titular no Guia.");
  const primary = holder.identity.source === "primary_guest";
  if (
    primary &&
    (holder.identity.approved_checkin !== true ||
      (expected.checkinStatus !== undefined && expected.checkinStatus !== "approved"))
  )
    return pending(
      "Identidade pendente: aprovação do Web Check-in não confirmada. Atualize novamente.",
    );
  if (!primary && expected.checkinStatus && expected.checkinStatus !== "not_sent")
    return pending(
      "Identidade pendente: confira o principal e a aprovação do Web Check-in no Guia.",
    );
  const resolved = (values: CoherentIdentity): StatementIdentity => {
    const saved = expected.stored;
    // Um CPF e um passaporte podem ter os mesmos dígitos e titulares distintos.
    if (
      saved &&
      (["guest_cpf", "guest_document"] as const).some(
        (key) => saved[key]?.trim() && documentKey(saved[key]) !== documentKey(values[key] ?? ""),
      )
    )
      return pending(
        "Identidade pendente: número ou tipo de documento diferente do salvo no ADM. Confira as duas fichas antes de substituir.",
      );
    return { complete: true, values };
  };
  if (
    holder.identity.source === "reservation" &&
    holder.identity.source_id !== expected.reservationId
  ) {
    return pending("Identidade pendente: a origem informada não corresponde à reserva consultada.");
  }
  if (holder.document_status === "valid_cpf") {
    const cpf = holder.cpf?.trim() ?? "";
    if (
      !cpfFormat.test(cpf) ||
      !isValidCpf(cpf) ||
      (holder.document_type && holder.document_type !== "cpf")
    ) {
      return pending("Identidade pendente: CPF ausente ou inválido na resposta do APP.");
    }
    const digits = cpf.replace(/\D/g, "");
    if (
      holder.document !== null &&
      (!cpfFormat.test(holder.document.trim()) || documentKey(holder.document) !== digits)
    ) {
      return pending("Identidade pendente: campos de documento divergentes na resposta do APP.");
    }
    return resolved({ guest_name: holder.name, guest_cpf: digits, guest_document: null });
  }
  const document = holder.document?.trim();
  const key = documentKey(document ?? "");
  const number = key.replace(
    /^(?:dni|passaporte|pasaporte|passport|crnm|rne|rnm|rg|documentoestrangeiro)/i,
    "",
  );
  const type = holder.document_type;
  if (
    !document ||
    holder.cpf !== null ||
    !/^[\p{L}\d]{4,40}$/u.test(key) ||
    number.length < 4 ||
    !/\d/.test(number) ||
    /^(.)\1+$|X{3}|^CPF/i.test(number) ||
    (/^[\dX]{11}$/.test(number) && number.includes("X")) ||
    (type ? !foreignTypes.has(type) : !/\p{L}/u.test(key))
  ) {
    return pending(
      "Identidade pendente: documento estrangeiro incompleto ou incompatível com o CPF informado.",
    );
  }
  return resolved({ guest_name: holder.name, guest_cpf: null, guest_document: document });
}
