import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../../integrations/supabase/types";
import { isOwnerPortalCode } from "../owner-portal-code";
import { audit, permit, resolve, resume, seal, stillCurrent } from "./link.server";
import { directPortfolio, directReport } from "./portfolio.server";

import { readDirectGuide } from "./guide.server";
import { calendarResult, isGuideWindow } from "./calendar-contract";

const code = z.string().refine(isOwnerPortalCode);
const data = z.discriminatedUnion("action", [
  z
    .object({ action: z.literal("open"), code, secret: z.string().regex(/^[0-9a-f]{64}$/) })
    .strict(),
  z.object({ action: z.literal("resume"), code }).strict(),
  z.object({ action: z.literal("exit"), code }).strict(),
  z
    .object({
      action: z.literal("calendar"),
      code,
      from: z.string().date(),
      until: z.string().date(),
    })
    .strict(),
  z
    .object({
      action: z.literal("statement"),
      code,
      ref: z.string().regex(/^[0-9a-f]{64}$/),
      cpf: z.string().regex(/^\d{11}$/),
    })
    .strict(),
  z
    .object({
      action: z.literal("download"),
      code,
      ref: z.string().regex(/^[0-9a-f]{64}$/),
      cpf: z.string().regex(/^\d{11}$/),
    })
    .strict(),
]);
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
const refuse = (status = 403, cookie?: string) =>
  new Response(null, {
    status,
    headers: { ...headers, ...(cookie ? { "Set-Cookie": cookie } : {}) },
  });

async function read(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > 512) return null;
  const stream = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 512) {
        await stream.cancel();
        return null;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return data.safeParse(JSON.parse(body + decoder.decode())).data ?? null;
  } catch {
    return null;
  }
}

export async function serveDirect(
  request: Request,
  db: SupabaseClient<Database>,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const from = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    const local = import.meta.env.DEV && url.hostname === "127.0.0.1";
    if (
      request.method !== "POST" ||
      url.search ||
      from !== url.origin ||
      (!local &&
        !["https://adm.stayogramado.com.br", "https://stayo-adm.lovable.app"].includes(
          url.origin,
        )) ||
      (site && site !== "same-origin") ||
      request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json" ||
      request.headers.get("x-stayo-portal") !== "1"
    )
      return refuse();
    const input = await read(request);
    if (!input || (input.action === "calendar" && !isGuideWindow(input))) return refuse(400);
    const name = "__Host-stayo-direct-" + input.code;
    const setCookie = (value: string, age: number) =>
      name + "=" + value + "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" + age;
    const clear = setCookie("", 0);
    const cookie = (request.headers.get("cookie") ?? "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + "="))
      ?.slice(name.length + 1);
    const link =
      input.action === "open"
        ? await resolve(db, input.code, input.secret)
        : cookie
          ? await resume(db, input.code, cookie)
          : null;
    if (input.action === "exit") {
      if (link) await audit(db, link, "closed").catch(() => undefined);
      return refuse(204, clear);
    }
    if (!link) return refuse(401, clear);
    if (input.action === "calendar") {
      if (!(await permit(db, link, "calendar"))) return refuse(429);
      const { from, until } = input;
      const properties = link.calendarOnly
        ? await (await import("./assigned-calendar.server")).assignedCalendar(db, link, from, until)
        : await readDirectGuide(db, link, from, until);
      const result = calendarResult.parse({ from, until, properties });
      if (!(await stillCurrent(db, link))) return refuse(401, clear);
      return Response.json(result, { headers });
    }
    if (input.action === "download" || input.action === "statement") {
      if (!!link.calendarOnly !== (input.action === "statement")) return refuse();
      if (!(await permit(db, link, "download_attempt"))) return refuse(429);
      const pdf =
        input.action === "statement"
          ? await (
              await import("./assigned-calendar.server")
            ).approvedStatement(db, link, input.ref, input.cpf)
          : await directReport(db, link.ownerId, link.generation, input.ref, input.cpf);
      if (!pdf?.length) return refuse();
      if (!(await stillCurrent(db, link))) return refuse(401, clear);
      await audit(db, link, "download");
      return new Response(new Uint8Array(pdf), {
        headers: {
          ...headers,
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="Stayo-relatorio.pdf"',
        },
      });
    }
    if (!(await permit(db, link, "opened"))) return refuse(429);
    // A opção no cabeçalho mantém os clientes e servidores anteriores compatíveis
    // com os corpos estritos de open/resume. O calendário conserva sua própria cota.
    const hint = request.headers.get("x-stayo-calendar");
    const width =
      link.calendarOnly && (hint === "5" || hint === "7" || hint === "31")
        ? (Number(hint) as 5 | 7 | 31)
        : undefined;
    if (width && !(await permit(db, link, "calendar"))) return refuse(429);
    const result = link.calendarOnly
      ? await (await import("./assigned-calendar.server")).assignedPortfolio(db, link, width)
      : await directPortfolio(db, link.ownerId, link.generation);
    const calendar =
      "initialCalendar" in result ? calendarResult.parse(result.initialCalendar) : null;
    if (!(await stillCurrent(db, link))) return refuse(401, clear);
    const age = Math.floor((link.until - Date.now()) / 1000);
    if (age <= 0) return refuse(401, clear);
    return Response.json(
      {
        code: input.code,
        ...(link.calendarOnly ? { calendarOnly: true } : {}),
        ...(calendar ? { initialCalendar: calendar } : {}),
        ttl: age,
        reviewing: result.reviewing,
        properties: result.properties.map(({ ref, label }) => ({ ref, label })),
        reports: result.reports.map(({ ref, propertyRef, label, competence }) => ({
          ref,
          propertyRef,
          label,
          competence,
        })),
      },
      {
        headers: {
          ...headers,
          ...(input.action === "open" ? { "Set-Cookie": setCookie(await seal(link), age) } : {}),
        },
      },
    );
  } catch {
    return refuse(503);
  }
}
