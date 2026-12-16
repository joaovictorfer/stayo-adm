import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, LoaderCircle, LockKeyhole } from "lucide-react";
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
  "welcome" | "closed" | "loading" | "error" | "invalid" | "active" | "logoutError" | "limited";
const copy = {
  welcome: [
    "Seus imóveis em um só lugar",
    "Consulte o calendário e acompanhe as próximas entradas e saídas.",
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

export function OwnerCalendar({ entry }: { entry: { value: string } }) {
  const [view, setView] = useState<View>(entry.value ? "welcome" : "loading");
  const [data, setData] = useState<CalendarData | null>(null);
  const [now, setNow] = useState(Date.now);
  const [refreshing, refresh] = useState(false);
  const state = useRef({
    csrf: "",
    epoch: 0,
    readAt: 0,
    serverAt: 0,
    expires: 0,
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
    async (period: Period | null, activity: boolean) => {
      const s = state.current;
      if (s.logout) return;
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
      try {
        const path = period ? "calendar?" + new URLSearchParams(period) : "overview";
        const result: CalendarData = await api(path, {
          headers: {
            "X-Owner-Activity": activity ? "1" : "0",
            ...(s.csrf ? { "X-Owner-Context": s.csrf } : {}),
          },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (ticket !== s.epoch || document.hidden) return;
        if (
          !result.properties.length ||
          !Number.isFinite(result.now) ||
          !(Date.parse(result.expiresAt) > result.now)
        )
          throw 401;
        s.csrf = result.csrf;
        s.period = { from: result.from, until: result.until };
        s.readAt = performance.now();
        s.wallTime = Date.now();
        s.serverAt = result.now;
        s.expires = Date.parse(result.expiresAt);
        s.controller = null;
        s.private = true;
        s.dirty = false;
        setNow(result.now);
        setData(result);
        setView("active");
        refresh(false);
      } catch (error) {
        if (ticket === s.epoch)
          clear(error === 401 || error === 403 ? "invalid" : error === 429 ? "limited" : "error");
      }
    },
    [clear],
  );
  const onRange = useCallback(
    (from: string, until: string) => {
      const s = state.current;
      if (!s.private || (s.period && s.period.from <= from && s.period.until >= until)) return;
      void load({ from, until }, s.dirty);
    },
    [load],
  );
  async function open() {
    if (!entry.value) return load(null, true);
    const token = /^k=([A-Za-z0-9_-]{43})$/.exec(entry.value)?.[1];
    if (!token) {
      entry.value = "";
      clear("invalid");
      return;
    }
    setView("loading");
    try {
      const grant = await api("sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      entry.value = "";
      state.current.csrf = grant.csrf;
      await load(null, true);
    } catch (e) {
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
      await api("session", { method: "DELETE", headers: { "X-CSRF-Token": s.csrf } });
      s.csrf = "";
      clear("closed");
    } catch (e) {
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
      setNow((previous) => Math.max(previous, current));
      if (elapsed >= 60_000 && !s.controller) void load(s.period, s.dirty);
    }, 1000);

    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("keydown", touch);
    document.addEventListener("pointerdown", touch);
    if (!entry.value) {
      if (document.hidden) paused = true;
      else void load(null, false);
    }
    return () => {
      clearInterval(timer);
      s.controller?.abort();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("keydown", touch);
      document.removeEventListener("pointerdown", touch);
    };
  }, [clear, entry, load]);
  useEffect(() => {
    if (!data) return;
    const deadlines = [
      Date.parse(data.expiresAt),
      ...data.properties.map((p) => Date.parse(p.validThrough ?? "")),
    ].filter((t) => Number.isFinite(t) && t > now);
    const next = Math.min(...deadlines);
    if (!Number.isFinite(next)) return;
    const s = state.current;
    const wait =
      next - s.serverAt - Math.max(performance.now() - s.readAt, Date.now() - s.wallTime);
    const timer = setTimeout(
      () => {
        if (!s.private) return;
        if (next >= s.expires) clear("invalid");
        else setNow(next);
      },
      Math.max(0, wait),
    );
    return () => clearTimeout(timer);
  }, [data, now, clear]);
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
        {!pending && view !== "invalid" && view !== "closed" && (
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

const take = (window as Window & { takeOwnerLink?: () => string }).takeOwnerLink;
const entry = { value: take ? take() : "invalid" };
createRoot(document.getElementById("owner")!).render(<OwnerCalendar entry={entry} />);
