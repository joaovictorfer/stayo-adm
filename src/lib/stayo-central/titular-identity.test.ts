import { describe, expect, it } from "vitest";
import { IDENTITY_PENDING, hasPendingIdentity, identityPendingMarkers } from "../payout-identity";
import { readStatementIdentity } from "./statement-identity";

const reservationId = "33333333-3333-4333-8333-333333333333";
const propertyId = "22222222-2222-4222-8222-222222222222";
const primaryId = "44444444-4444-4444-8444-444444444444";
const expected = { reservationId, propertyId };
const syntheticCpf = "529.982.247-25";
const holder = {
  status: "resolved",
  name: "Titular Sintético",
  cpf: syntheticCpf,
  document: syntheticCpf,
  document_status: "valid_cpf",
  document_visibility: "sensitive_scope",
  identity: { version: 1, source: "reservation", source_id: reservationId },
};
const statement = (changes: Record<string, unknown> = {}) => ({
  reservation: { id: reservationId },
  property: { id: propertyId },
  titular_guest: { ...holder, ...changes },
});

describe("identidade inteira do statement v1 (somente dados sintéticos)", () => {
  it("aceita o conjunto da reserva e limpa documento estrangeiro obsoleto", () => {
    expect(readStatementIdentity(statement(), expected)).toEqual({
      complete: true,
      values: { guest_name: "Titular Sintético", guest_cpf: "52998224725", guest_document: null },
    });
  });
  it("aceita o conjunto do principal único declarado pelo APP", () => {
    expect(
      readStatementIdentity(
        statement({ identity: { version: 1, source: "primary_guest", source_id: primaryId } }),
        expected,
      ).complete,
    ).toBe(true);
  });
  it("estrangeiro não precisa de CPF e limpa o CPF anterior", () => {
    expect(
      readStatementIdentity(
        statement({
          cpf: null,
          document_status: "non_cpf_document",
          document: " TEST-PASSPORT-01 ",
        }),
        expected,
      ),
    ).toEqual({
      complete: true,
      values: {
        guest_name: "Titular Sintético",
        guest_cpf: null,
        guest_document: "TEST-PASSPORT-01",
      },
    });
  });
  it.each([
    { identity: undefined },
    { identity: { version: 2, source: "reservation", source_id: reservationId } },
    { identity: { version: 1, source: "none", source_id: null } },
    { identity: { version: 1, source: "reservation", source_id: primaryId } },
    { identity: { version: 1, source: "primary_guest", source_id: null } },
    { name: null },
    { name: "   " },
    { cpf: null, document: null },
    { status: "ambiguous" },
    { status: "missing" },
    { document_visibility: "restricted" },
    { document_status: "missing" },
    { cpf: "00000000000" },
    { cpf: "CPF52998224725" },
    { document: "000.000.000-00" },
    { document_status: "non_cpf_document", document: "TEST-PASSPORT-01" },
    { document_status: "non_cpf_document", cpf: null, document: " " },
  ])("rejeita fonte, completude, escopo ou documento não confiável: %j", (changes) => {
    const result = readStatementIdentity(statement(changes), expected);
    expect(result.complete).toBe(false);
    expect(result).not.toHaveProperty("values");
  });
  it.each([
    undefined,
    {},
    { ...statement(), reservation: { id: primaryId } },
    { ...statement(), property: { id: primaryId } },
    { ...statement(), property: null },
  ])("exige resposta da reserva e imóvel consultados", (response) => {
    expect(readStatementIdentity(response, expected).complete).toBe(false);
  });
  it("não aceita imóvel sem vínculo configurado", () => {
    expect(readStatementIdentity(statement(), { reservationId, propertyId: null }).complete).toBe(
      false,
    );
  });
  it("reconcilia só a pendência de identidade sem apagar pendências financeiras", () => {
    expect(identityPendingMarkers(["gross", IDENTITY_PENDING, "payout_pending"], true)).toEqual([
      "gross",
      "payout_pending",
    ]);
    expect(identityPendingMarkers(["gross", IDENTITY_PENDING], false)).toEqual([
      "gross",
      IDENTITY_PENDING,
    ]);
    expect(identityPendingMarkers(null, false)).toEqual([IDENTITY_PENDING]);
    expect(hasPendingIdentity({ missing_amounts: [IDENTITY_PENDING] })).toBe(true);
    expect(hasPendingIdentity({})).toBe(false);
  });
});
