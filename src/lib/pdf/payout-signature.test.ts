import { describe, expect, it } from "vitest";
import { readPayoutSignature } from "./payout-signature";

describe("assinatura manuscrita do relatório", () => {
  it("aceita somente uma imagem PNG real fornecida pelo usuário", async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "assinatura.png", { type: "image/png" });
    const result = await readPayoutSignature(file);
    expect(result.name).toBe("assinatura.png");
    expect(result.mime).toBe("image/png");
    expect(result.dataUrl).toMatch(/^data:image\/png;base64,/);
  });
  it("recusa texto e não gera substituto", async () => {
    await expect(readPayoutSignature(new File(["texto"], "assinatura.txt", { type: "text/plain" }))).rejects.toThrow("PNG ou JPG");
  });
  it("limita a imagem local a 2 MB", async () => {
    await expect(readPayoutSignature(new File([new Uint8Array(2 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" }))).rejects.toThrow("2 MB");
  });
});
