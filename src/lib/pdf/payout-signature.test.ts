import { afterEach, describe, expect, it, vi } from "vitest";
import { loadDefaultPayoutSignature, readPayoutSignature } from "./payout-signature";
import signatureAsset from "../../assets/assinatura-jv.png.asset.json";

afterEach(() => vi.unstubAllGlobals());

describe("assinatura manuscrita do relatório", () => {
  it("carrega a mesma imagem padrão sem exigir um arquivo a cada relatório", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchImage = vi.fn(async () => new Response(png));
    vi.stubGlobal("fetch", fetchImage);
    const monthly = await loadDefaultPayoutSignature();
    const annual = await loadDefaultPayoutSignature();
    expect(fetchImage).toHaveBeenCalledWith(signatureAsset.url);
    expect(monthly.bytes).toEqual(png);
    expect(annual.bytes).toEqual(monthly.bytes);
    expect(monthly.name).toBe("assinatura-jv.png");
  });
  it("não gera documento sem assinatura quando a imagem padrão falha", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );
    await expect(loadDefaultPayoutSignature()).rejects.toThrow("assinatura padrão");
  });
  it("aceita somente uma imagem PNG real fornecida pelo usuário", async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "assinatura.png", {
      type: "image/png",
    });
    const result = await readPayoutSignature(file);
    expect(result.name).toBe("assinatura.png");
    expect(result.mime).toBe("image/png");
    expect(result.dataUrl).toMatch(/^data:image\/png;base64,/);
  });
  it("recusa texto e não gera substituto", async () => {
    await expect(
      readPayoutSignature(new File(["texto"], "assinatura.txt", { type: "text/plain" })),
    ).rejects.toThrow("PNG ou JPG");
  });
  it("limita a imagem local a 2 MB", async () => {
    await expect(
      readPayoutSignature(
        new File([new Uint8Array(2 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" }),
      ),
    ).rejects.toThrow("2 MB");
  });
});
