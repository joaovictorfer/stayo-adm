import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  PortalShell,
  PortalEmptyState,
  PortalSkeleton,
} from "@/components/portal/PortalExperience";
import { Portfolio } from "@/components/portal/portfolio/Portfolio";
import { calendarWindow, widthGroup } from "@/components/portal/portfolio/calendar";
import { isOwnerPortalCode } from "@/lib/owner-portal-code";
import { calendarResult } from "@/lib/portal-direct/calendar-contract";
import { localISODate } from "@/lib/local-date";

export const Route = createFileRoute("/portal/$codigo")({
  head: () => ({
    meta: [
      { title: "Portal do proprietário — Stayo" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  headers: () => ({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
  }),
  component: OwnerEntry,
  errorComponent: () => <Notice kind="error" />,
});
const ref = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().min(1).max(120);
function matches(properties: { ref: string }[], result: z.infer<typeof calendarResult>) {
  const refs = new Set(properties.map((p) => p.ref));
  return (
    properties.length === refs.size &&
    result.properties.length === refs.size &&
    result.properties.every((row) => refs.has(row.ref))
  );
}
const scope = z
  .object({
    properties: z.array(z.object({ ref, label }).strict()),
    reports: z.array(
      z
        .object({
          ref,
          propertyRef: ref,
          label,
          competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        })
        .strict(),
    ),
    reviewing: z.boolean(),
    calendarOnly: z.literal(true).optional(),
    initialCalendar: calendarResult.optional(),
    code: z.string(),
    ttl: z.number().positive().max(1800),
  })
  .strict()
  .refine(
    (page) =>
      !page.initialCalendar ||
      (page.calendarOnly && matches(page.properties, page.initialCalendar)),
  );
type Screen = "loading" | "error" | "invalid" | "expired" | "closed" | "limit" | "incomplete";
const notices = {
  error: ["Não conseguimos abrir o portal", "Confira a conexão e tente novamente."],
  invalid: ["Endereço inválido", "Confira se copiou o link completo que a Stayo enviou."],
  expired: [
    "Acesso encerrado",
    "Abra novamente o link completo que recebeu da Stayo. Se o prazo terminou, peça um novo link à equipe.",
  ],
  closed: ["Portal fechado", "Use seu link completo para abrir o portal novamente."],
  limit: ["Aguarde um pouco", "Houve muitas tentativas. Tente novamente em alguns minutos."],
  incomplete: [
    "É preciso o link completo",
    "Peça à equipe Stayo o link atualizado da sua ficha. O código de cadastro sozinho não abre o portal.",
  ],
};
function Notice({ kind, retry }: { kind: Screen; retry?: () => void }) {
  return (
    <PortalShell width="compact" footer="Stayo · Sinta-se em casa.">
      <div className="p-6">
        {kind === "loading" ? (
          <div role="status">
            <p className="mb-4 text-sm">Abrindo seu portal…</p>
            <PortalSkeleton rows={2} />
          </div>
        ) : (
          <PortalEmptyState
            title={notices[kind][0]!}
            description={notices[kind][1]!}
            {...(retry && { action: { label: "Tentar novamente", onClick: retry } })}
          />
        )}
      </div>
    </PortalShell>
  );
}
function OwnerEntry() {
  const { codigo } = Route.useParams();
  const code = codigo.toUpperCase();
  return isOwnerPortalCode(code) ? <Wallet key={code} code={code} /> : <Notice kind="invalid" />;
}

function send(body: Record<string, string>, signal?: AbortSignal) {
  return fetch("/api/public/portal-direct", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Stayo-Portal": "1",
      ...((body["action"] === "open" || body["action"] === "resume") && {
        "X-Stayo-Calendar": String(widthGroup()),
      }),
    },
    body: JSON.stringify(body),
    cache: "no-store",
    referrerPolicy: "no-referrer",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    ...(signal && { signal }),
  });
}

function takeHash() {
  const raw = window.location.hash.slice(1);
  if (raw) history.replaceState(history.state, "", location.pathname);
  const event = new CustomEvent("stayo-direct-once", {
    detail: (value: string) => {
      captured = value;
    },
  });
  let captured = "";
  window.dispatchEvent(event);
  return raw || captured;
}

function Wallet({ code }: { code: string }) {
  const [page, setPage] = useState<Screen | z.infer<typeof scope>>("loading");
  const [attempt, retry] = useState(0);
  const secret = useRef("");
  const fresh = useRef(true);
  const closed = useRef(false);
  const refresh = useCallback(() => retry((n) => n + 1), []);
  const expire = useCallback(() => setPage("expired"), []);

  useEffect(() => {
    let live = true;
    let timeout: number | undefined;
    const controller = new AbortController();
    const hide = () => {
      controller.abort();
      window.clearTimeout(timeout);
      setPage("loading");
    };
    const show = () => {
      if (!closed.current) refresh();
      else setPage("closed");
    };
    const visibility = () => {
      if (document.hidden) hide();
      else show();
    };
    const change = () => {
      hide();
      secret.current = takeHash();
      closed.current = false;
      fresh.current = true;
      refresh();
    };
    async function load() {
      if (closed.current) return;
      if (fresh.current) {
        secret.current = takeHash() || secret.current;
        fresh.current = false;
      }
      if (secret.current && !/^[a-f0-9]{64}$/.test(secret.current)) {
        secret.current = "";
        setPage("invalid");
        return;
      }
      setPage("loading");
      const opening = !!secret.current;
      const deadline = window.setTimeout(() => {
        if (live && !controller.signal.aborted) {
          controller.abort();
          setPage("error");
        }
      }, 25000);
      try {
        const res = await send(
          opening ? { action: "open", code, secret: secret.current } : { action: "resume", code },
          controller.signal,
        );
        if (!live || controller.signal.aborted) return;
        if (!res.ok) {
          if (res.status === 429) {
            setPage("limit");
            return;
          }
          if (res.status >= 500) {
            setPage("error");
            return;
          }
          secret.current = "";
          setPage(opening ? "expired" : "incomplete");
          return;
        }
        const state = scope.parse(await res.json());
        if (state.code !== code) throw Error();
        if (!live || controller.signal.aborted) return;
        secret.current = "";
        timeout = window.setTimeout(() => setPage("expired"), state.ttl * 1000);
        setPage(state);
      } catch {
        if (live && !controller.signal.aborted) setPage("error");
      } finally {
        window.clearTimeout(deadline);
      }
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", reopen);
    window.addEventListener("hashchange", change);
    document.addEventListener("visibilitychange", visibility);
    function reopen(event: PageTransitionEvent) {
      if (event.persisted) show();
    }
    queueMicrotask(() => {
      if (live && !document.hidden) void load();
    });
    return () => {
      live = false;
      controller.abort();
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", reopen);
      window.removeEventListener("hashchange", change);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [attempt, code, refresh]);
  if (typeof page === "string")
    return (
      <Notice kind={page} {...((page === "error" || page === "limit") && { retry: refresh })} />
    );
  return (
    <ConnectedPortfolio
      page={page}
      refresh={refresh}
      expire={expire}
      exit={() => {
        closed.current = true;
        secret.current = "";
        setPage("closed");
        void send({ action: "exit", code }).catch(() => undefined);
      }}
    />
  );
}

type Period = { from: string; until: string };
type Loaded = { period: Period; rows: z.infer<typeof calendarResult>["properties"] | null };

function ConnectedPortfolio({
  page,
  refresh,
  expire,
  exit,
}: {
  page: z.infer<typeof scope>;
  refresh: () => void;
  expire: () => void;
  exit: () => void;
}) {
  const { code } = page;
  const [today, setToday] = useState(localISODate);
  const [initial] = useState<Loaded | null>(() => {
    const calendar = page.initialCalendar;
    if (!calendar) return null;
    // O fuso ou a largura podem ter mudado durante a abertura.
    const { start, until } = calendarWindow(
      today,
      today,
      page.properties.length === 1 ? 31 : widthGroup(),
    );
    if (calendar.from !== start || calendar.until !== until) return null;
    return { period: { from: start, until }, rows: calendar.properties };
  });
  const [period, changePeriod] = useState<Period | null>(initial?.period ?? null);
  const [loaded, setLoaded] = useState(initial);
  const onRange = useCallback((from: string, until: string) => {
    changePeriod((p) => (p?.from === from && p.until === until ? p : { from, until }));
  }, []);
  const pauseCalendar = useCallback(() => {
    changePeriod(null);
    setLoaded(null);
  }, []);
  const retry = () => {
    if (period) changePeriod({ ...period });
    else refresh();
  };
  useEffect(() => {
    if (!period || !page.properties.length) return;
    let again: number | undefined;
    function schedule(range: Period, rows: Loaded["rows"]) {
      // Não renovar a sessão. Ao trocar a aba, o pai desmonta a carteira.
      if (rows?.some((r) => r.guideStatus === "ready")) {
        again = window.setTimeout(() => {
          setToday(localISODate());
          changePeriod({ ...range });
        }, 120000);
      }
    }
    // Só a primeira montagem usa o resultado da abertura. Navegar de volta,
    // atualizar e repetir uma tentativa geram um novo objeto de período.
    if (period === initial?.period) {
      schedule(period, initial.rows);
      return () => window.clearTimeout(again);
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
      setLoaded({ period, rows: null });
    }, 25000);
    async function read(range: Period) {
      try {
        const response = await send({ action: "calendar", code, ...range }, signal);
        if (signal.aborted) return;
        if (response.status === 401) {
          expire();
          return;
        }
        if (!response.ok) throw Error();
        const result = calendarResult.parse(await response.json());
        if (signal.aborted) return;
        if (result.from !== range.from || result.until !== range.until) throw Error();
        if (!matches(page.properties, result)) {
          if (page.calendarOnly) {
            setLoaded(null);
            refresh();
            return;
          }
          throw Error();
        }
        setLoaded({ period: range, rows: result.properties });
        schedule(range, result.properties);
      } catch {
        if (!signal.aborted) setLoaded({ period: range, rows: null });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    // Descartar cliques intermediários durante a navegação rápida por mês.
    const delay = window.setTimeout(() => void read(period), 120);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      window.clearTimeout(delay);
      window.clearTimeout(again);
    };
  }, [period, code, page, expire, refresh, initial]);
  const result = loaded?.period === period ? loaded : null;
  return (
    <Portfolio
      status="ready"
      startOnCalendar={!!page.calendarOnly}
      properties={page.properties.map((p) => {
        const row = result?.rows?.find((r) => r.ref === p.ref);
        return {
          ...p,
          nights: row?.nights ?? {},
          guideStatus: row?.guideStatus ?? "loading",
          validThrough: null,
          lastReliableAt: null,
        };
      })}
      now={Date.now()}
      today={today}
      onRange={onRange}
      retry={retry}
      pauseCalendar={pauseCalendar}
      rangeError={!!result && !result.rows}
      refreshing={!!period && !result}
      exit={exit}
      direct={{
        code,
        reviewing: page.reviewing,
        calendarOnly: !!page.calendarOnly,
        reports: page.reports,
        download: async (ref, cpf, signal) => {
          const res = await send(
            { action: page.calendarOnly ? "statement" : "download", code, ref, cpf },
            signal,
          );
          if (res.status === 401 && !signal.aborted) expire();
          if (!res.ok) throw Error(res.status === 429 ? "limit" : "denied");
          return res.blob();
        },
      }}
    />
  );
}
