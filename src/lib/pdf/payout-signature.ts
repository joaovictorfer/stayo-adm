import defaultSignature from "../../assets/assinatura-jv.png.asset.json";

export interface PayoutSignature {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
  dataUrl: string;
  name: string;
}

/** Shared real signature for monthly and annual administrative downloads. Fail closed if unavailable. */
export async function loadDefaultPayoutSignature(): Promise<PayoutSignature> {
  const response = await fetch(defaultSignature.url);
  if (!response.ok)
    throw new Error("Não foi possível carregar a assinatura padrão. Tente novamente.");
  const blob = await response.blob();
  return readPayoutSignature(new File([blob], "assinatura-jv.png", { type: "image/png" }));
}

/** Leitura local da imagem real; nenhum upload, armazenamento ou traço gerado. */
export async function readPayoutSignature(file: File): Promise<PayoutSignature> {
  if (file.type !== "image/png" && file.type !== "image/jpeg")
    throw new Error("Envie a assinatura em PNG ou JPG.");
  if (!file.size || file.size > 2 * 1024 * 1024)
    throw new Error("A imagem da assinatura deve ter até 2 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768)
    binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return {
    bytes,
    mime: file.type,
    dataUrl: `data:${file.type};base64,${btoa(binary)}`,
    name: file.name,
  };
}
