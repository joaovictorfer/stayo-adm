import { z } from "zod";

export const uuid = z.string().uuid();
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export class PortalFailure extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 412 | 429 | 503 = 503) {
    super("Portal indisponível");
  }
}
export function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
export async function hash(domain: string, value: string) {
  const bytes = new TextEncoder().encode(domain + ":" + value);
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), (x) => x.toString(16).padStart(2, "0")).join("");
}
export const sessionDigest = (token: string) => hash("owner-session:v1", token);
export const linkDigest = (token: string) => hash("owner-access:v1", token);

// Somente o servidor recebe a lista revisada. Vincular a decisão à composição
// completa impede que uma transferência ou um novo imóvel herde uma aprovação.
const approval = z
  .object({
    localOwnerId: uuid,
    revision: digest,
    labels: z.record(
      uuid,
      z
        .string()
        .trim()
        .min(1)
        .max(60)
        .regex(/^[\p{L}\p{N} .·()–-]+$/u),
    ),
  })
  .strict();
export type Settings = {
  origin: string;
  credential: string;
  reviewed: Record<string, z.infer<typeof approval>>;
};
export function settings(env = process.env): Settings | null {
  try {
    const origin = env["OWNER_CALENDAR_ORIGIN"];
    const admin = env["OWNER_CALENDAR_ADMIN_ORIGIN"];
    const credential = env["OWNER_CALENDAR_CORE_TOKEN"];
    if (
      env["OWNER_CALENDAR_ENABLED"] !== "true" ||
      !origin ||
      !admin ||
      origin === admin ||
      ![origin, admin].every((s) => s.startsWith("https://") && new URL(s).origin === s) ||
      !credential ||
      !/^stk_[0-9a-f]{16}_[\w-]{43}$/.test(credential) ||
      credential === env["STAYO_API_TOKEN"]
    )
      return null;
    const reviewed = z
      .record(uuid, approval)
      .parse(JSON.parse(env["OWNER_CALENDAR_REVIEWED"] ?? "{}"));
    return { origin, credential, reviewed };
  } catch {
    return null;
  }
}

const reply = z.discriminatedUnion("ok", [
  z
    .object({
      ok: z.literal(true),
      owner_id: uuid.optional(),
      core_owner_id: uuid.optional(),
      expires_at: z.string().datetime({ offset: true }).optional(),
    })
    .strict(),
  z
    .object({ ok: z.literal(false), code: z.enum(["invalid", "forbidden", "scope", "limited"]) })
    .strict(),
]);
export type Access = (
  action:
    | "subject"
    | "issue"
    | "revoke"
    | "resolve"
    | "exchange"
    | "verify"
    | "logout"
    | "suspend"
    | "rate",
  args: Record<string, unknown>,
) => Promise<Extract<z.infer<typeof reply>, { ok: true }>>;
export function accessFor(requestId: string, signal: AbortSignal): Access {
  return async (action, args) => {
    const { supabaseAdmin } = await import("../../integrations/supabase/client.server");
    // A função é uma proposta separada das migrations. Sem instalação, falhar fechado.
    type Proposed = {
      rpc(
        name: "owner_calendar_access",
        args: { p_action: string; p_args: Record<string, unknown> },
      ): {
        abortSignal(s: AbortSignal): PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
    const { data, error } = await (supabaseAdmin as unknown as Proposed)
      .rpc("owner_calendar_access", {
        p_action: action,
        p_args: { ...args, request_id: requestId },
      })
      .abortSignal(signal);
    if (error) throw new PortalFailure();
    const result = reply.parse(data);
    if (!result.ok)
      throw new PortalFailure(
        ({ invalid: 401, forbidden: 403, scope: 409, limited: 429 } as const)[result.code],
      );
    return result;
  };
}
