import { coreReader } from "./core.server";
import type { ManagementCommand } from "./management.functions";
import {
  accessFor,
  linkDigest,
  PortalFailure,
  randomSecret,
  settings,
  uuid,
} from "./security.server";

export async function manageOwnerCalendar(
  actorId: string,
  input: ManagementCommand,
): Promise<
  | { ok: true; url?: string; expiresAt?: string }
  | { ok: false; code: "disabled" | "scope" | "unavailable" }
> {
  try {
    const signal = AbortSignal.timeout(8000);
    const access = accessFor(crypto.randomUUID(), signal);
    const who = { owner_id: uuid.parse(input.ownerId), actor_id: uuid.parse(actorId) };
    // Continuar podendo revogar se o Core estiver fora ou o portal desligado.
    if (input.action === "revoke") {
      await access("revoke", who);
      return { ok: true };
    }
    const config = settings();
    if (!config) return { ok: false, code: "disabled" };
    // A ficha aberta pode estar desatualizada. Só o servidor determina o sujeito.
    const local = await access("subject", who);
    const subject = local.core_owner_id;
    if (
      !subject ||
      local.owner_id !== who.owner_id ||
      subject !== input.expectedSubject ||
      config.reviewed[subject]?.localOwnerId !== who.owner_id
    )
      return { ok: false, code: "scope" };
    const book = await coreReader(config, subject, signal).portfolio();
    if (!book.ids.length) return { ok: false, code: "scope" };
    const secret = randomSecret();
    const result = await access("issue", {
      ...who,
      core_owner_id: subject,
      token_hash: await linkDigest(secret),
      ttl_hours: input.ttlHours,
      access_revision: book.revision,
      property_ids: book.ids,
    });
    if (!result.expires_at || result.core_owner_id !== subject || result.owner_id !== who.owner_id)
      throw new PortalFailure();
    return {
      ok: true,
      url: config.origin + "/portal/proprietario#k=" + secret,
      expiresAt: result.expires_at,
    };
  } catch (e) {
    return {
      ok: false,
      code: e instanceof PortalFailure && e.status === 409 ? "scope" : "unavailable",
    };
  }
}
