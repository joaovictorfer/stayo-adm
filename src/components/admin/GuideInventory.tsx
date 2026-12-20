import { useCallback, useEffect, useState } from "react";
import { ChevronDown, RotateCw, UserRoundPlus } from "lucide-react";
import { PortalAssignments } from "./PortalAssignments";
import { Portfolio } from "../portal/portfolio/Portfolio";
import { Button } from "../ui/button";
import { addDaysISO, formatBrasiliaDateTime, localISODate } from "@/lib/local-date";
import { consultInventory, type Inventory } from "@/lib/portal-direct/inventory.functions";

type Snapshot = Extract<Inventory, { status: "ready" }>;
const reasonText = {
  unlinked: "Sem ficha vinculada",
  withheld: "Vínculo em revisão",
  noOwner: "Falta indicar o titular no Admin",
  noTitle: "Titular não confirmado pelo Guia",
  identity: "Conferir o titular da ficha com o Guia",
  inactive: "Cadastro fora da situação ativa",
  checkAccess: "Conferir a autorização individual",
};

function ManageButton({ open }: { open: () => void }) {
  return (
    <Button type="button" onClick={open}>
      <UserRoundPlus aria-hidden /> Vincular proprietários
    </Button>
  );
}

function Coverage({
  snapshot,
  onlyLinked,
  toggle,
  refresh,
  open,
}: {
  snapshot: Snapshot;
  onlyLinked: boolean;
  toggle: () => void;
  refresh: () => void;
  open: () => void;
}) {
  const { items, checkedAt, absent, unmatched } = snapshot;
  const total = items.reduce((n, i) => n + (i.upcoming ?? 0), 0);
  const withheld = items.reduce((n, i) => n + (i.code === null ? (i.upcoming ?? 0) : 0), 0);
  const disputed = items.reduce((n, i) => n + (i.disputed ?? 0), 0);
  const failed = items.filter((i) => i.guideStatus === "unavailable").length;
  return (
    <section
      aria-label="Conferência do Guia"
      className="border-b border-[var(--admin-border)] bg-white px-4 py-3 text-[var(--admin-text)]"
    >
      <div className="mx-auto max-w-[980px] text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-semibold">Guia Stayo · {items.length} imóveis ativos</p>
            <p className="text-xs text-[var(--admin-muted)]">{formatBrasiliaDateTime(checkedAt)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ManageButton open={open} />
            <Button type="button" variant="outline" onClick={refresh}>
              <RotateCw aria-hidden /> Atualizar
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-3">
          <div
            className="inline-flex gap-1 rounded-lg bg-slate-100 p-1"
            role="group"
            aria-label="Imóveis no calendário"
          >
            {["Todos do Guia", "Com ficha vinculada"].map((name, i) => (
              <button
                type="button"
                key={name}
                aria-pressed={onlyLinked === (i === 1)}
                onClick={() => {
                  if (onlyLinked !== (i === 1)) toggle();
                }}
                className="cursor-pointer rounded-md px-3 py-2 text-xs font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-[var(--admin-primary)] aria-pressed:shadow-sm"
              >
                {name}
              </button>
            ))}
          </div>
          <span className="text-xs text-[var(--admin-muted)]">
            Consulta interna por imóvel do Guia
          </span>
        </div>
        <details className="group mt-2">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2">
            <span>
              <strong className="tabular-nums">{total}</strong> reservas em andamento ou futuras ·{" "}
              <strong>{withheld}</strong>{" "}
              {onlyLinked ? "fora da grade por vínculo pendente" : "com vínculo de ficha pendente"}
              {disputed > 0 && <> · {disputed} em conferência de cancelamento</>}
              {failed > 0 && " · Leitura incompleta"}
            </span>
            <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
          </summary>
          <p className="mb-2 text-xs text-[var(--admin-muted)]">
            Totais de todos os imóveis desde hoje. Reservas sem ficha ou em revisão aparecem apenas
            pelo código oficial do Guia. A consulta não libera acesso ao portal. O Guia pode omitir
            reservas e bloqueios.
          </p>
          {!!failed && <p role="alert">Imóveis sem leitura nesta contagem — {failed}.</p>}
          {!!unmatched && <p>Registros atuais sem imóvel identificado no Guia — {unmatched}.</p>}
          {!!absent && <p>Fichas com identificador ausente do catálogo do Guia — {absent}.</p>}
          <ul className="max-h-80 divide-y overflow-y-auto">
            {items.map((i) => (
              <li key={i.ref} className="flex items-center justify-between gap-3 py-2 pr-2">
                <div>
                  <strong>{i.label}</strong>
                  {i.code && (
                    <span className="ml-2 text-xs text-[var(--admin-muted)]">{i.code}</span>
                  )}
                  <p className="text-xs text-[var(--admin-muted)]">{reasonText[i.reason]}</p>
                  {!!i.disputed && (
                    <p className="text-xs font-semibold text-amber-900">
                      Conferir cancelamento na Ayrton · {i.disputed} fora do total
                    </p>
                  )}
                </div>
                <span className="shrink-0 text-right text-xs tabular-nums">
                  {i.upcoming === null ? (
                    "Sem leitura"
                  ) : (
                    <>
                      {i.upcoming} {i.upcoming === 1 ? "reserva" : "reservas"}
                      {i.blocks ? (
                        <span className="block">
                          {i.blocks} {i.blocks === 1 ? "bloqueio" : "bloqueios"}
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}

type Period = { from: string; until: string };
const initial = () => {
  const day = localISODate();
  return { from: addDaysISO(day, -31), until: addDaysISO(day, 45) };
};

// Sem credencial de proprietário ou cache persistente. Não montar agenda ou
// sincronização financeira. Ocultar a leitura anterior ao perder a aba.
export function GuideInventory({ exit, focus = "" }: { exit: () => void; focus?: string }) {
  const [managing, setManaging] = useState(!!focus);
  return managing ? (
    <PortalAssignments focus={focus} back={() => setManaging(false)} />
  ) : (
    <InventoryCalendar exit={exit} open={() => setManaging(true)} />
  );
}

function InventoryCalendar({ exit, open }: { exit: () => void; open: () => void }) {
  const [onlyLinked, restrict] = useState(false);
  const [period, change] = useState<Period>(initial);
  const [visible, show] = useState(true);
  const [result, save] = useState<{ period: Period; data: Inventory } | null>(null);
  const refresh = useCallback(() => change((p) => ({ ...p })), []);
  const onRange = useCallback((from: string, until: string) => {
    change((p) =>
      p.from <= from && p.until >= until
        ? p
        : { from: addDaysISO(from, -18), until: addDaysISO(until, 18) },
    );
  }, []);
  useEffect(() => {
    function check() {
      show(!document.hidden);
      if (document.hidden) save(null);
    }
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, []);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    const timer = window.setTimeout(() => {
      consultInventory({ data: period })
        .then((data) => {
          window.clearTimeout(timeout);
          if (live) save({ period, data });
        })
        .catch(() => {
          window.clearTimeout(timeout);
          if (live) save({ period, data: { status: "unavailable" } });
        });
    }, 150);
    const timeout = window.setTimeout(() => {
      live = false;
      save({ period, data: { status: "unavailable" } });
    }, 30000);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
    };
  }, [period, visible]);
  const data = result?.data;
  const pending = result?.period !== period;
  if (!data || !visible || data.status !== "ready") {
    const denied = data?.status === "denied";
    return (
      <div className="flex flex-wrap items-center justify-center gap-3 p-8 text-sm">
        <p role="status">
          {pending || !visible
            ? "Consultando imóveis e reservas no Guia…"
            : denied
              ? "Acesso restrito à administração."
              : "Não foi possível conferir as reservas do Guia."}
        </p>
        {!pending && visible && !denied && (
          <Button onClick={refresh} variant="outline">
            Tentar novamente
          </Button>
        )}
        {visible && !denied && <ManageButton open={open} />}
      </div>
    );
  }
  const properties = data.items
    .filter((i) => !onlyLinked || i.code !== null)
    .map((i) => ({
      ref: i.ref,
      label: i.code === null ? i.label + " · Guia" : i.label,
      nights: pending ? {} : i.nights,
      guideStatus: pending ? ("loading" as const) : i.guideStatus,
      lastReliableAt: null,
      validThrough: null,
    }));
  return (
    <div className="[&_.op-agenda]:scroll-mt-20 [&_.op-individual>section]:top-20">
      {pending ? (
        <p role="status" className="bg-white p-4 text-center text-sm">
          Atualizando reservas…
        </p>
      ) : (
        <Coverage
          snapshot={data}
          onlyLinked={onlyLinked}
          toggle={() => restrict((v) => !v)}
          refresh={refresh}
          open={open}
        />
      )}
      {properties.length ? (
        <Portfolio
          startOnCalendar
          status="ready"
          properties={properties}
          today={data.today}
          now={Date.now()}
          refreshing={pending}
          rangeError={false}
          retry={refresh}
          onRange={onRange}
          exit={exit}
        />
      ) : (
        <p role="status" className="p-6 text-center text-sm">
          Nenhum calendário operacional disponível. Confira os vínculos acima.
        </p>
      )}
    </div>
  );
}
