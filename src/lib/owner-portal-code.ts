// Identificador público estável. Não é senha, token de convite nem prova de vínculo.
// Este formato também é conferido no preflight do Admin. Não trocar a versão
// sem preservar a resolução dos endereços já distribuídos.
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const scope = "stayo-owner-portal:v1:";

export function isOwnerPortalCode(value: string): boolean {
  return value.length === 16 && /^[0-9A-HJKMNP-TV-Z]+$/.test(value);
}

export async function ownerPortalCode(ownerId: string): Promise<string> {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ownerId))
    throw new Error("Cadastro sem identificador válido.");
  const bytes = new TextEncoder().encode(scope + ownerId.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  // Dez bytes do digest em base 32, sem caracteres ambíguos.
  let code = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of digest.subarray(0, 10)) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += alphabet[(buffer >>> bits) & 31];
    }
  }
  return code;
}

export function ownerPortalUrl(code: string, origin: string): string {
  if (!isOwnerPortalCode(code)) throw new Error("Código inválido.");
  const base =
    origin === "https://stayo-adm.lovable.app" ? "https://adm.stayogramado.com.br" : origin;
  return new URL("/portal/" + code, base).href;
}

/** Só estes destinos internos podem sobreviver ao login. */
export function portalReturnPath(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (/^\/portal\/imovel\/[a-f0-9]{64}$/.test(value)) return value;
  if (!value.startsWith("/portal/")) return;
  const code = value.slice("/portal/".length);
  return isOwnerPortalCode(code) ? value : undefined;
}
