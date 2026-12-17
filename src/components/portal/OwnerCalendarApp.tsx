import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, LoaderCircle, LockKeyhole } from "lucide-react";
import { accessDayEnd } from "../../lib/owner-calendar/access-day";
import { PortalShell } from "./PortalExperience";
import { Portfolio } from "./portfolio/Portfolio";
import type { Property } from "./portfolio/calendar";
import "../../styles.css";

type CalendarData = {
  now: number;
  today: string;
  from: string;
  until: string;
  properties: Property[];
  expiresAt: string;
  csrf: string;
};
type Period = { from: string; until: string };
type View =
  | "welcome"
  | "noLink"
  | "closed"
  | "loading"
  | "error"
  | "invalid"
  | "active"
  | "logoutError"
  | "limited";
const copy = {
  welcome: [
    "Seus imóveis em um só lugar",
    "Consulte o calendário e acompanhe as próximas entradas e saídas.",
  ],
  noLink: [
    "Abra seu link pessoal",
    "Para consultar seus imóveis, abra novamente o link que você recebeu da Stayo.",
  ],
  closed: ["Você saiu do portal", "Use seu link pessoal para entrar novamente."],
  loading: ["Conferindo seu acesso…", ""],
  invalid: [
    "Acesso indisponível",
    "Abra o link completo que você recebeu. Se ele venceu, solicite um novo à equipe Stayo.",
  ],
  error: [
    "Não foi possível confirmar seu acesso agora",
    "Verifique sua conexão e tente novamente.",
  ],
  logoutError: [
    "Saída não confirmada",
    "Tente novamente para encerrar a sessão neste dispositivo.",
  ],
  limited: ["Muitas tentativas", "Aguarde um minuto antes de tentar novamente."],
};
const common = { "X-Stayo-Portal": "1" };
async function api(path: string, init: RequestInit = {}) {
  const response = await fetch("/api/owner/v1/" + path, {
    ...init,
    headers: { ...common, ...init.headers },
    redirect: "error",
    cache: "no-store",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
    signal: init.signal ?? AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw response.status;
  if (response.status !== 204) return (await response.json()).data;
}

type Entry = { value: string | null; signal: AbortSignal };
export function OwnerCalendar({ entry }: { entry: Entry }) {
  const [view, setView] = useState<View>(() =>
    entry.value === null ? "noLink" : entry.value ? "welcome" : "invalid",
  );
  const [data, setData] = useState<CalendarData | null>(null);
  const [now, setNow] = useState(Date.now);
  const [refreshing, refresh] = useState(false);
  const state = useRef({
    csrf: "",
    epoch: 0,
    readAt: 0,
    serverAt: 0,
    expires: 0,
    dayEnd: 0,
    controller: null as AbortController | null,
    period: null as Period | null,
    private: false,
    dirty: false,
    logout: false,
    waiting: false,
    wallTime: 0,
  });
  const clear = useCallback((next: View) => {
    const s = state.current;
    s.epoch++;
    s.controller?.abort();
    s.controller = null;
    s.private = false;
    s.period = null;
    setData(null);
    setView(next);
    refresh(false);
  }, []);
  const load = useCallback(
    async (period: Period | null, activity: boolean, retryTomorrow = true): Promise<void> => {
      const s = state.current;
      if (s.logout || entry.signal.aborted) return;
      if (!s.csrf) return clear("invalid");
      if (document.hidden) {
        s.waiting = true;
        return;
      }
      s.waiting = false;
      s.controller?.abort();
      const ticket = ++s.epoch;
      const controller = (s.controller = new AbortController());
      s.period = period;
      if (s.private) refresh(true);
      else setView("loading");
      // Iniciar o relógio antes da chamada. O instante do servidor vem na
      // resposta e o tempo inteiro de ida e volta limita a validade por cima.
      const readAt = performance.now(),
        wallTime = Date.now();
      try {
        const path = period ? "calendar?" + new URLSearchParams(period) : "overview";
        const result: CalendarData = await api(path, {
          headers: {
            "X-Owner-Activity": activity ? "1" : "0",
            "X-Owner-Context": s.csrf,
          },
          signal: AbortSignal.any([entry.signal, controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (entry.signal.aborted || ticket !== s.epoch || document.hidden) return;
        const current = result.now + Math.max(performance.now() - readAt, Date.now() - wallTime);
        if (
          result.csrf !== s.csrf ||
          !result.properties.length ||
          !Number.isFinite(current) ||
          !(Date.parse(result.expiresAt) > current)
        )
          throw 401;
        const dayEnd = accessDayEnd(result.today, result.now);
        if (!Number.isFinite(dayEnd)) throw 409;
        // A resposta pode ter cruzado a meia-noite em trânsito. Nunca montar a
        // carteira anterior, nem entrar em repetição se o servidor estiver atrasado.
        if (current >= dayEnd) {
          if (!retryTomorrow) throw 409;
          clear("loading");
          return load(null, false, false);
        }
        s.dayEnd = dayEnd;
        s.period = { from: result.from, until: result.until };
        s.readAt = readAt;
        s.wallTime = wallTime;
        s.serverAt = result.now;
        s.expires = Date.parse(result.expiresAt);
        s.controller = null;
        s.private = true;
        s.dirty = false;
        setNow(current);
        setData(result);
        setView("active");
        refresh(false);
      } catch (error) {
        if (!entry.signal.aborted && ticket === s.epoch)
          clear(error === 401 || error === 403 ? "invalid" : error === 429 ? "limited" : "error");
      }
    },
    [clear, entry],
  );
  const rollover = useCallback(() => {
    const s = state.current;
    if (!s.private || s.logout || entry.signal.aborted) return;
    // A nova vigência pode ter outra carteira ou nenhuma. Retirar toda a
    // projeção antes de consultar o servidor sem atividade do usuário.
    flushSync(() => clear("loading"));
    s.dirty = false;
    void load(null, false, false);
  }, [clear, entry, load]);
  const onRange = useCallback(
    (from: string, until: string) => {
      const s = state.current;
      if (!s.private || (s.period && s.period.from <= from && s.period.until >= until)) return;
      void load({ from, until }, s.dirty);
    },
    [load],
  );
  async function open() {
    if (entry.signal.aborted) return;
    if (state.current.csrf) return load(null, true);
    const token = entry.value;
    if (!token) return clear("invalid");
    setView("loading");
    try {
      const grant = await api("sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        signal: AbortSignal.any([entry.signal, AbortSignal.timeout(10_000)]),
      });
      if (entry.signal.aborted) return;
      entry.value = "";
      if (!/^[a-f0-9]{64}$/.test(grant?.csrf)) throw 401;
      state.current.csrf = grant.csrf;
      await load(null, true);
    } catch (e) {
      if (entry.signal.aborted) return;
      if (e === 400 || e === 401 || e === 403) {
        entry.value = "";
        clear("invalid");
      } else clear(e === 429 ? "limited" : "error");
    }
  }
  async function exit() {
    const s = state.current;
    s.logout = true;
    clear("loading");
    try {
      await api("session", {
        method: "DELETE",
        headers: { "X-CSRF-Token": s.csrf },
        signal: AbortSignal.any([entry.signal, AbortSignal.timeout(10_000)]),
      });
      if (entry.signal.aborted) return;
      s.csrf = "";
      clear("closed");
    } catch (e) {
      if (entry.signal.aborted) return;
      clear(e === 401 ? "closed" : "logoutError");
    }
  }
  useEffect(() => {
    const s = state.current;
    let paused = false;
    const hide = () => {
      if (!s.private && !s.controller) return;
      paused = true;
      // Mascarar antes de o navegador guardar a página no histórico.
      document.getElementById("owner")!.hidden = true;
      clear("loading");
    };
    const show = () => {
      if (document.hidden || (!paused && !s.waiting) || s.logout) return;
      paused = false;
      document.getElementById("owner")!.hidden = false;
      void load(null, false);
    };
    const visibility = () => (document.hidden ? hide() : show());
    const touch = (e: Event) => {
      if (e.isTrusted && s.private) s.dirty = true;
    };
    const timer = setInterval(() => {
      if (!s.private || document.hidden) return;
      const elapsed = Math.max(performance.now() - s.readAt, Date.now() - s.wallTime);
      const current = s.serverAt + elapsed;
      if (current >= s.expires) {
        clear("invalid");
        return;
      }
      if (current >= s.dayEnd) return rollover();
      setNow((previous) => Math.max(previous, current));
      if (elapsed >= 60_000 && !s.controller) void load(s.period, s.dirty);
    }, 1000);

    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("keydown", touch);
    document.addEventListener("pointerdown", touch);
    return () => {
      s.epoch++;
      s.csrf = "";
      clearInterval(timer);
      s.controller?.abort();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("keydown", touch);
      document.removeEventListener("pointerdown", touch);
    };
  }, [clear, entry, load, rollover]);
  useEffect(() => {
    if (!data) return;
    const s = state.current;
    const dayEnd = s.dayEnd;
    const deadlines = [
      dayEnd,
      Date.parse(data.expiresAt),
      ...data.properties.map((p) => Date.parse(p.validThrough ?? "")),
    ].filter((t) => Number.isFinite(t) && t > now);
    const next = Math.min(...deadlines);
    if (!Number.isFinite(next)) return;
    const wait =
      next - s.serverAt - Math.max(performance.now() - s.readAt, Date.now() - s.wallTime);
    const timer = setTimeout(
      () => {
        if (!s.private || dayEnd !== s.dayEnd) return;
        const current =
          s.serverAt + Math.max(performance.now() - s.readAt, Date.now() - s.wallTime);
        if (Math.max(next, current) >= s.expires) clear("invalid");
        else if (Math.max(next, current) >= dayEnd) rollover();
        else setNow(next);
      },
      Math.max(0, Math.ceil(wait)),
    );
    return () => clearTimeout(timer);
  }, [data, now, clear, rollover]);
  if (view === "active" && data) {
    return (
      <Portfolio
        key={data.csrf}
        status="ready"
        properties={data.properties}
        today={data.today}
        now={now}
        exit={exit}
        refreshing={refreshing}
        rangeError={false}
        retry={() => void load(state.current.period, true)}
        onRange={onRange}
      />
    );
  }
  const [title, body] = copy[view === "active" ? "loading" : view];
  const pending = view === "loading";
  const Icon = pending ? LoaderCircle : view === "welcome" ? CalendarDays : LockKeyhole;
  return (
    <PortalShell width="compact" footer="Este acesso é pessoal. Guarde seu link em segurança.">
      <div className="space-y-5 px-6 py-9" role="status">
        <Icon size={32} className={pending ? "animate-spin" : "text-[#234d47]"} aria-hidden />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {body && <p className="text-base leading-relaxed text-slate-600">{body}</p>}
        {!pending && view !== "invalid" && view !== "noLink" && view !== "closed" && (
          <button
            className="min-h-12 w-full rounded-xl bg-[#234d47] px-5 py-3 font-semibold text-white"
            onClick={view === "logoutError" ? exit : open}
          >
            {view === "welcome" ? "Abrir meu portal" : "Tentar novamente"}
          </button>
        )}
      </div>
    </PortalShell>
  );
}

// Cada entrada na mesma página tem seu próprio ciclo, sem restaurar por cookie.
// A troca cancela leituras, troca de sessão e saída que ainda estejam em trânsito.
const host = document.getElementById("owner")!;
const root = createRoot(host);
let previous: AbortController | undefined;
let visit = 0;
function enter(fragment: string | null) {
  previous?.abort();
  previous = new AbortController();
  const value = fragment === null ? null : (/^k=([A-Za-z0-9_-]{43})$/.exec(fragment)?.[1] ?? "");
  const entry = { value, signal: previous.signal };
  flushSync(() => root.render(<OwnerCalendar key={++visit} entry={entry} />));
  host.hidden = false;
}
const take = (window as Window & { takeOwnerLink?: (callback: typeof enter) => void })
  .takeOwnerLink;
if (take) take(enter);
else enter(null);
