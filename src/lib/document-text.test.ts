import { describe, expect, it } from "vitest";
import { normalizeDocumentControls } from "./document-text";

describe("Caracteres de controle nos documentos", () => {
  const controls = Array.from({ length: 32 }, (_, code) => String.fromCharCode(code)).join("");
  const label = "São José & família · nº 3 🏠";

  it("preserva apenas tabulação e quebras de linha entre os controles C0 no Word", () => {
    expect(normalizeDocumentControls(label + controls + "Fim", "docx")).toBe(label + "\t\n\rFim");
  });

  it("mantém palavras separadas e caracteres Unicode intactos no PDF", () => {
    expect(normalizeDocumentControls(label + controls + "Fim", "pdf")).toBe(
      label + " ".repeat(32) + "Fim",
    );
  });
});
