import { describe, expect, it } from "vitest";
import {
  listedProposalTotal,
  portfolioProperty,
  proposalStatusLabel,
  supplierCategoryLabels,
  supplierName,
} from "./implementation-portfolio";

describe("carteira de implantação", () => {
  it("diferencia imóveis pelo nome e código comercial sem substituir o vínculo ausente", () => {
    const property = {
      code: "IMP-01234",
      condominium_name: "Edifício Modelo",
      unit: "B02",
      nickname: "Apartamento de teste",
    };
    expect(portfolioProperty(property)).toEqual({ name: property.nickname, code: property.code });
    expect(portfolioProperty({ ...property, nickname: null })?.name).toBe("Edifício Modelo · B02");
    expect(portfolioProperty(null)).toBeNull();
  });
  it("informa o estado da versão individual sem inferir aceite", () => {
    expect(
      ["accepted", "published", "draft", "superseded", null, "outro"].map(proposalStatusLabel),
    ).toEqual([
      "Aceita",
      "Publicada",
      "Rascunho",
      "Substituída",
      "Estado indisponível",
      "Estado indisponível",
    ]);
  });
  it("não transforma valor ausente em isenção", () => {
    expect(listedProposalTotal(0)).toBe(0);
    expect(listedProposalTotal(78.9)).toBe(78.9);
    for (const value of [null, undefined, "", -1, NaN, Infinity]) {
      expect(listedProposalTotal(value)).toBeNull();
    }
  });
  it("respeita a implantação de cada categoria personalizada, independentemente da ordem", () => {
    const categories = [
      { implementation_id: "A", key: "custom_pia", label: "Cuba da cozinha" },
      { implementation_id: "B", key: "custom_pia", label: "Cuba do lavabo" },
    ];
    for (const order of [categories, [...categories].reverse()]) {
      const label = supplierCategoryLabels(order);
      expect(label({ implementation_id: "A", category_key: "custom_pia" })).toBe("Cuba da cozinha");
      expect(label({ implementation_id: "B", category_key: "custom_pia" })).toBe("Cuba do lavabo");
      expect(label({ implementation_id: "C", category_key: "custom_pia" })).toBe(
        "Categoria indisponível",
      );
    }
  });
  it("reconhece categorias padrão mesmo sem consulta de personalizadas e não expõe chaves", () => {
    const label = supplierCategoryLabels([]);
    expect(label({ implementation_id: "A", category_key: "eletrica" })).toBe("Elétrica");
    expect(label({ implementation_id: "A", category_key: "custom_termo" })).toBe(
      "Categoria indisponível",
    );
  });
  it("separa empresa do catálogo, entrada livre e resposta ausente", () => {
    const record = { other_name: "Nome livre", supplier_catalog: { name: "Catálogo" } };
    expect(supplierName({ ...record, answer: "catalog" })).toBe("Catálogo");
    expect(supplierName({ ...record, answer: "other" })).toBe("Nome livre");
    expect(supplierName({ ...record, answer: "unknown" })).toBe("Não informado");
    expect(supplierName({ ...record, answer: "not_applicable" })).toBe("Não se aplica");
  });
});
