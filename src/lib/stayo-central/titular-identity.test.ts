import { describe, expect, it, vi } from "vitest";
vi.mock("./http.server", () => ({ createCentralHttp: vi.fn() }));
import { titularIdentity } from "./sync.server";

describe("identidade do titular vinda do STAYO APP", () => {
  it("CPF válido é salvo só com dígitos", () => expect(titularIdentity({ status: "resolved", cpf: "529.982.247-25" })).toEqual({ guest_cpf: "52998224725" }));
  it("estrangeiro salva o documento informado", () => expect(titularIdentity({ status: "resolved", cpf: null, document_status: "non_cpf_document", document: "AB123456" })).toEqual({ guest_document: "AB123456" }));
  it("titular ausente não apaga nada", () => expect(titularIdentity({ status: "missing", cpf: null })).toEqual({}));
});
