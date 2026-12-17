import { expect, it } from "vitest";
import { ownerAdminEditSchema, ownerRecordName } from "./owner-form-validation";
import {
  isOwnerPortalCode,
  ownerPortalCode,
  ownerPortalUrl,
  portalReturnPath,
} from "./owner-portal-code";

const id = "8ea82fb9-db15-412b-9db5-3eee9dc65d05";
const code = "KPTDJE6EPAYRQ8SA";
it("preserva o endereço e a versão ao mudar o nome ou incluir imóveis", async () => {
  expect(await ownerPortalCode(id)).toBe(code);
  expect(await ownerPortalCode(id.toUpperCase())).toBe(code);
  expect(isOwnerPortalCode(code)).toBe(true);
  expect(ownerPortalUrl(code, "https://stayo-adm.lovable.app")).toBe(
    "https://adm.stayogramado.com.br/portal/" + code,
  );
  expect(ownerPortalUrl(code, "http://127.0.0.1:8235")).toBe(
    "http://127.0.0.1:8235/portal/" + code,
  );
  await expect(ownerPortalCode("Lia")).rejects.toThrow();
});
it("distingue cadastros e mantém o alfabeto de leitura", async () => {
  const codes = await Promise.all(
    Array.from({ length: 512 }, () => ownerPortalCode(crypto.randomUUID())),
  );
  expect(new Set(codes).size).toBe(codes.length);
  expect(codes.every(isOwnerPortalCode)).toBe(true);
});
it("só permite retorno do login para os links de imóvel anteriores", () => {
  const path = "/portal/imovel/" + "b".repeat(64);
  expect(portalReturnPath(path)).toBe(path);
  expect(portalReturnPath("/portal/" + code)).toBeUndefined();
});
it.each([
  "/portal/inicio",
  "/portal/login",
  "/portal/previa",
  "/portal/../" + code,
  "/portal/" + code + "?admin=1",
  "/portal/" + code + "/",
  "/portal/" + "I".repeat(16),
  "//outro.invalid/portal/" + code,
  "https://outro.invalid/portal/" + code,
  null,
])("descarta retorno sem permissão %s", (path) => {
  expect(portalReturnPath(path)).toBeUndefined();
});
it("aceita editar um nome curto sem exigir telefone nem liberar conta", () => {
  expect(
    ownerAdminEditSchema.parse({ name: "  Lu ", phone: null, email: null, document: null }).name,
  ).toBe("Lu");
  for (const invalid of ["", " ", "9-", "A 1"])
    expect(ownerRecordName.safeParse(invalid).success).toBe(false);
});
