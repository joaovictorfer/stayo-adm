import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Check,
  ChevronRight,
  Copy,
  Link2,
  RotateCw,
  Search,
  Unlink,
} from "lucide-react";
import { AdminEmptyState, AdminPageHeader, AdminStatusBadge } from "./AdminPrimitives";
import { OwnerPortfolioFilters } from "./OwnerPortfolioFilters";
import { Button } from "@/components/ui/button";
import { BrazilianDateInput } from "@/components/ui/brazilian-date-input";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatBrasiliaDateTime, formatCalendarDate, parseCalendarDate } from "@/lib/local-date";
import { ownerPortalUrl } from "@/lib/owner-portal-code";
import { manageAssignments } from "@/lib/portal-direct/assignment.functions";
import type {
  AssignmentCommand,
  AssignmentList,
  AssignmentOwner,
  AssignmentResult,
  AssignmentUnit,
} from "@/lib/portal-direct/assignment-contract";

import { useAuthSession } from "@/lib/auth/session";
const PortalStatementEditor = lazy(() =>
  import("./PortalStatementEditor").then((m) => ({ default: m.PortalStatementEditor })),
);
type Execute = (cmd: AssignmentCommand) => Promise<AssignmentResult>;
const execute: Execute = (data) => manageAssignments({ data });
const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s-]/g, "");
const searchText = (s: string) => s.split("#", 1)[0]?.replace(/^.*\/portal\//i, "") ?? "";
const personKey = (o: AssignmentOwner) => normalize(o.name + " " + o.code);
const ownerFor = (unit: AssignmentUnit, list: AssignmentList) =>
  unit.blocked && !unit.assignment
    ? undefined
    : list.owners.find((o) => o.id === (unit.assignment?.ownerId ?? unit.suggestedId));

function state(unit: AssignmentUnit) {
  if (unit.blocked || unit.assignment?.status === "review") return "Em revisão";
  if (unit.assignment?.status === "expired") return "Vencido";
  return unit.assignment ? "Vinculado" : "Pendente";
}

// Uma decisão por imóvel. Dados de acesso só existem no diálogo durante a sessão visível.
export function PortalAssignments({
  back,
  run = execute,
  focus = "",
}: {
  back: () => void;
  run?: Execute;
  focus?: string;
}) {
  const { profile, session, status } = useAuthSession();
  const canReview =
    status === "authenticated" &&
    profile?.active &&
    profile.role === "super_admin" &&
    profile.id === session?.user.id;
  const [editor, editStatement] = useState<{
    propertyId: string;
    revision: string;
    label: string;
    ownerName: string;
    start: string;
    end: string | null;
    actor: string;
  } | null>(null);
  const [generation, reload] = useState(0);
  const [visible, show] = useState(true);
  const [list, setList] = useState<AssignmentList | "unavailable" | "denied" | null>(null);
  const [selected, select] = useState<AssignmentUnit | null>(null);
  const [search, setSearch] = useState(focus.startsWith("IMV-") ? focus : "");
  const [filter, setFilter] = useState<"all" | "pending" | "linked">("all");
  function refresh() {
    select(null);
    setList(null);
    reload((n) => n + 1);
  }
  useEffect(() => {
    function hide() {
      show(false);
      select(null);
      setList(null);
      setSearch(focus.startsWith("IMV-") ? focus : "");
    }
    function check() {
      if (document.hidden) hide();
      else show(true);
    }
    check();
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [focus]);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    const timer = window.setTimeout(() => {
      live = false;
      setList("unavailable");
    }, 30000);
    void run({ action: "list" })
      .then((r) => {
        if (live)
          setList(r.status === "ready" ? r : r.status === "denied" ? "denied" : "unavailable");
      })
      .catch(() => {
        if (live) setList("unavailable");
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [generation, visible, run]);

  const data = typeof list === "object" ? list : null;
  const fromOwner = data?.owners.find((o) => o.code === focus);
  const ownerContext = !!focus && !focus.startsWith("IMV-");
  const availableUnits = (data?.items ?? []).filter(
    (i) =>
      !ownerContext ||
      (!!fromOwner && (i.assignment?.ownerId ?? i.suggestedId ?? fromOwner.id) === fromOwner.id),
  );
  const linked = availableUnits.filter((i) => state(i) === "Vinculado").length;
  const term = normalize(search);
  const rows =
    availableUnits
      .filter((i) => {
        if (!data) return false;
        const ready = state(i) === "Vinculado";
        if (filter !== "all" && ready !== (filter === "linked")) return false;
        const person = ownerFor(i, data);
        return normalize([i.label, i.ref, i.code, person?.name, person?.code].join(" ")).includes(
          term,
        );
      })
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true })) ?? [];
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Button type="button" variant="ghost" onClick={back} className="px-1">
        <ArrowLeft aria-hidden /> Voltar ao calendário
      </Button>
      <AdminPageHeader
        title="Vincular proprietários"
        description="Selecione o imóvel para liberar o calendário. Cada proprietário usa um único link."
        actions={
          data && (
            <Button type="button" variant="outline" onClick={refresh}>
              <RotateCw aria-hidden /> Atualizar
            </Button>
          )
        }
      />
      {!list && (
        <p role="status" className="p-6 text-sm">
          Conferindo imóveis e proprietários…
        </p>
      )}
      {list === "denied" && <p role="alert">Acesso restrito à administração.</p>}
      {list === "unavailable" && (
        <AdminEmptyState
          title="Não foi possível conferir os vínculos"
          action={<Button onClick={refresh}>Tentar novamente</Button>}
        />
      )}
      {data && ownerContext && !fromOwner && (
        <p role="alert" className="text-sm">
          Cadastro indisponível para vínculo manual. Confira a titularidade oficial na ficha.
        </p>
      )}
      {data && (!ownerContext || fromOwner) && (
        <>
          {fromOwner && (
            <p className="text-sm text-[var(--admin-muted)]">
              Selecione um imóvel para <strong>{fromOwner.name}</strong> · {fromOwner.code}. Confira
              o titular antes de confirmar.
            </p>
          )}
          <OwnerPortfolioFilters
            filter={filter}
            onFilter={setFilter}
            search={search}
            onSearch={(value) => setSearch(searchText(value))}
            placeholder="Imóvel, ficha, nome ou código"
            options={[
              { value: "all", label: "Todos", count: availableUnits.length },
              { value: "pending", label: "Pendentes", count: availableUnits.length - linked },
              { value: "linked", label: "Vinculados", count: linked },
            ]}
          />
          <div className="admin-panel overflow-hidden">
            {!rows.length ? (
              <AdminEmptyState
                title={
                  fromOwner && !availableUnits.length
                    ? "Nenhum imóvel disponível para este cadastro"
                    : data.items.length
                      ? "Nenhum imóvel neste filtro"
                      : "Nenhum imóvel ativo no Guia"
                }
                action={
                  availableUnits.length ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setFilter("all");
                        setSearch("");
                      }}
                    >
                      Limpar filtros
                    </Button>
                  ) : null
                }
              />
            ) : (
              <ul className="divide-y divide-[var(--admin-border)]">
                {rows.map((unit) => {
                  const person = ownerFor(unit, data);
                  const label = state(unit);
                  return (
                    <li key={unit.ref}>
                      <button
                        type="button"
                        onClick={() => select(unit)}
                        className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-[var(--admin-surface-subtle)] focus-visible:outline-2 focus-visible:-outline-offset-2 sm:grid-cols-[minmax(10rem,0.8fr)_minmax(0,1.4fr)_auto_auto]"
                      >
                        <span className="min-w-0">
                          <strong className="block">{unit.label}</strong>
                          <span className="text-xs text-[var(--admin-muted)]">
                            {[unit.ref !== unit.label && unit.ref, unit.code]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="min-w-0 break-words max-sm:col-span-full max-sm:row-start-2">
                          {person ? (
                            <>
                              {!unit.assignment && (
                                <span className="text-xs text-[var(--admin-muted)]">
                                  Na ficha ·{" "}
                                </span>
                              )}
                              {person.name}
                              <span className="block font-mono text-xs text-[var(--admin-muted)]">
                                {person.code}
                              </span>
                            </>
                          ) : (
                            !unit.blocked && (
                              <span className="text-[var(--admin-muted)]">
                                {unit.assignment
                                  ? "Cadastro indisponível"
                                  : "Escolher proprietário"}
                              </span>
                            )
                          )}
                          {unit.blocked && (
                            <span className="block text-xs text-amber-900">{unit.blocked}</span>
                          )}
                        </span>
                        <AdminStatusBadge
                          tone={
                            label === "Vinculado"
                              ? "success"
                              : label === "Pendente"
                                ? "neutral"
                                : "warning"
                          }
                        >
                          {label}
                        </AdminStatusBadge>
                        <ChevronRight aria-hidden className="size-4 text-[var(--admin-muted)]" />
                      </button>
                      {canReview &&
                        person &&
                        unit.assignment?.status === "active" &&
                        !unit.blocked &&
                        unit.code && (
                          <div className="px-4 pb-3">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                editStatement({
                                  propertyId: unit.ref,
                                  revision: unit.revision,
                                  label: unit.label,
                                  ownerName: person.name,
                                  start: unit.assignment!.start,
                                  end: unit.assignment!.end,
                                  actor: profile.id,
                                })
                              }
                            >
                              Revisar demonstrativo
                            </Button>
                          </div>
                        )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {selected && (
            <AssignmentDialog
              list={data}
              unit={selected}
              initialSearch={fromOwner?.code ?? ""}
              run={run}
              close={(changed) => (changed ? refresh() : select(null))}
            />
          )}
        </>
      )}
      {canReview && editor && editor.actor === profile.id && (
        <Suspense fallback={<p role="status">Abrindo demonstrativo…</p>}>
          <PortalStatementEditor {...editor} onClose={() => editStatement(null)} />
        </Suspense>
      )}
    </div>
  );
}

type LinkResult = Extract<AssignmentResult, { status: "linked" }>;
function LinkCopy({ result }: { result: LinkResult }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const url = ownerPortalUrl(result.code, window.location.origin) + "#" + result.secret;
  useEffect(() => {
    if (manual) field.current?.select();
  }, [manual]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManual(false);
    } catch {
      setCopied(false);
      setManual(true);
      field.current?.select();
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-sm">
        Link válido até {formatBrasiliaDateTime(result.expiresAt)}. Compartilhe somente com o
        titular.
      </p>
      <Button
        type="button"
        className="w-full"
        onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
      >
        <ExternalLink aria-hidden /> Abrir portal
      </Button>
      <Button type="button" variant="outline" className="w-full" onClick={copy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Link copiado" : "Copiar link"}
      </Button>
      {manual && (
        <>
          <p role="status" className="text-sm">
            Selecione e copie o endereço completo.
          </p>
          <Input
            aria-label="Endereço completo do portal"
            ref={field}
            value={url}
            readOnly
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      )}
    </div>
  );
}

function AssignmentDialog({
  initialSearch,
  list,
  unit,
  run,
  close,
}: {
  list: AssignmentList;
  unit: AssignmentUnit;
  initialSearch: string;
  run: Execute;
  close: (changed: boolean) => void;
}) {
  const { assignment, suggestedId, blocked, ref } = unit;
  const [person, choose] = useState(() => ownerFor(unit, list));
  const [link, setLink] = useState<LinkResult | null>(null);
  const [removed, setRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const active = useRef(false);

  const unitName = unit.label === ref ? ref : unit.label + " · " + ref;
  const available = person && !assignment && !blocked && person.link !== "existing";
  const canShowLink = !!person && assignment?.status === "active" && !blocked;
  const another = list.items.filter(
    (i) =>
      i.assignment?.status === "active" && i.assignment.ownerId === person?.id && i.ref !== ref,
  );

  async function submit(command: AssignmentCommand) {
    if (active.current || error || link || removed) return;
    active.current = true;
    setBusy(true);
    // Uma falha de rede exige nova leitura antes de outra tentativa.
    let timeout: number | undefined;
    try {
      const r = await Promise.race([
        run(command),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error()), 30000);
        }),
      ]);
      if (r.status === "removed" && command.action === "remove") setRemoved(true);
      else if (
        r.status === "linked" &&
        command.action !== "remove" &&
        r.code === person?.code &&
        /^[a-f0-9]{64}$/.test(r.secret) &&
        Date.parse(r.expiresAt) > Date.now()
      )
        setLink(r);
      else if (r.status === "denied") fail("Seu perfil não permite esta operação.");
      else if (r.status === "conflict")
        fail("O cadastro mudou. Atualize a lista e confira o vínculo.");
      else if (r.status === "blocked")
        fail("O vínculo precisa de revisão. Confira a ficha antes de continuar.");
      else throw new Error();
    } catch {
      fail("Não foi possível confirmar a operação. Atualize a lista antes de tentar novamente.");
    } finally {
      window.clearTimeout(timeout);
      active.current = false;
      setBusy(false);
    }
  }
  const done = !!(error || removed || link);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !active.current) close(done);
      }}
    >
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-md gap-4 overflow-y-auto rounded-xl p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{unitName}</DialogTitle>
          <DialogDescription>
            {unit.code && unit.code + " · "}
            {removed
              ? "Vínculo retirado"
              : link
                ? "Link do portal disponível"
                : assignment
                  ? "Acesso ao calendário"
                  : "Vincular proprietário"}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm">
            {error}
          </p>
        ) : removed ? (
          <p role="status" className="text-sm">
            O calendário deste imóvel foi retirado do link. Os outros imóveis permanecem como
            estavam.
          </p>
        ) : (
          <>
            {blocked && (
              <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
                {blocked}
              </p>
            )}
            {person ? (
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-[var(--admin-surface-subtle)] p-3 text-sm">
                <div className="min-w-0">
                  {suggestedId && !assignment && !link && (
                    <p className="text-xs text-[var(--admin-muted)]">
                      Proprietário indicado na ficha
                    </p>
                  )}
                  <strong className="block break-words">{person.name}</strong>
                  <span className="font-mono text-xs">{person.code}</span>
                </div>
                {!assignment && !suggestedId && !link && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      choose(undefined);
                    }}
                  >
                    Trocar
                  </Button>
                )}
              </div>
            ) : (
              !blocked &&
              (assignment || suggestedId ? (
                <p role="alert" className="text-sm">
                  Cadastro indisponível. Confira a ficha do proprietário.
                </p>
              ) : (
                <OwnerPicker initialSearch={initialSearch} list={list} choose={choose} />
              ))
            )}
            {link ? (
              <LinkCopy result={link} />
            ) : assignment ? (
              <CurrentAssignment
                unit={unit}
                busy={busy}
                submit={submit}
                another={another}
                canShowLink={canShowLink}
              />
            ) : available && person ? (
              <GrantForm
                unit={unit}
                person={person}
                busy={busy}
                list={list}
                submit={submit}
                another={another}
              />
            ) : (
              !blocked &&
              person?.link === "existing" && (
                <p role="alert" className="text-sm">
                  Este cadastro já tem outro tipo de link. Revise o acesso na ficha do proprietário.
                </p>
              )
            )}
          </>
        )}
        {done && (
          <Button variant="outline" onClick={() => close(true)}>
            {error ? "Atualizar lista" : "Voltar aos imóveis"}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OwnerPicker({
  initialSearch,
  list,
  choose,
}: {
  list: AssignmentList;
  initialSearch: string;
  choose: (owner: AssignmentOwner) => void;
}) {
  const [search, setSearch] = useState(initialSearch);
  const candidates = list.owners
    .filter((o) => personKey(o).includes(normalize(search)))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <div className="space-y-2">
      <label className="relative block">
        <Search aria-hidden className="absolute top-3 left-3 size-4 text-[var(--admin-muted)]" />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(searchText(e.target.value))}
          aria-label="Buscar proprietário"
          placeholder="Nome ou código de cadastro"
          className="h-10 pl-9"
          autoComplete="off"
        />
      </label>
      {candidates.length ? (
        <ul className="max-h-[44dvh] divide-y overflow-y-auto rounded-lg border">
          {candidates.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center justify-between gap-2 p-3 text-left text-sm hover:bg-[var(--admin-surface-subtle)]"
                onClick={() => choose(o)}
              >
                <span className="min-w-0 break-words">
                  {o.name}
                  <span className="block font-mono text-xs text-[var(--admin-muted)]">
                    {o.code}
                  </span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="py-3 text-sm">
          Cadastro não encontrado. Confira a busca ou cadastre em Proprietários.
        </p>
      )}
    </div>
  );
}
type Decision = {
  unit: AssignmentUnit;
  busy: boolean;
  submit: (command: AssignmentCommand) => Promise<void>;
  another: AssignmentUnit[];
};

function CurrentAssignment({
  unit,
  busy,
  submit,
  another,
  canShowLink,
}: Decision & { canShowLink: boolean }) {
  const [removing, remove] = useState(false);
  const { assignment, blocked, ref, revision } = unit;
  if (!assignment) return null;
  return (
    <>
      <div className="space-y-1 text-sm">
        <p>
          Calendário desde {formatCalendarDate(assignment.start)}
          {assignment.end && " até " + formatCalendarDate(assignment.end)}.
        </p>
        {!canShowLink && !blocked && (
          <p>{state(unit)}. Para refazer a autorização, retire primeiro este vínculo.</p>
        )}
        {another.length > 0 && (
          <p className="text-xs text-[var(--admin-muted)]">
            Mesmo link de {another.map((i) => i.label).join(", ")}.
          </p>
        )}
      </div>
      {removing ? (
        <>
          <p role="alert" className="text-sm">
            Retirar {unit.label} do portal? Os demais imóveis deste proprietário permanecerão como
            estão.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => remove(false)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void submit({
                  action: "remove",
                  ref,
                  revision,
                  ownerId: assignment.ownerId,
                  confirmed: true,
                })
              }
            >
              {busy ? "Retirando…" : "Confirmar retirada"}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant="ghost"
            className="px-1 text-destructive"
            disabled={busy}
            onClick={() => remove(true)}
          >
            <Unlink aria-hidden /> Retirar vínculo
          </Button>
          {canShowLink && (
            <Button
              disabled={busy}
              onClick={() =>
                void submit({
                  action: "link",
                  ref,
                  revision,
                  ownerId: assignment.ownerId,
                })
              }
            >
              <Link2 aria-hidden />
              {busy ? "Conferindo…" : "Ver link"}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function GrantForm({
  unit,
  busy,
  submit,
  another,
  person,
  list,
}: Decision & { person: AssignmentOwner; list: AssignmentList }) {
  const { ref, revision } = unit;
  const [start, setStart] = useState(list.today);
  const [end, setEnd] = useState("");
  const [confirmed, confirm] = useState(false);
  const dateOK =
    !!parseCalendarDate(start) &&
    start <= list.today &&
    (!end || (!!parseCalendarDate(end) && end >= list.today));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmed || !dateOK || busy) return;
        void submit({
          action: "assign",
          ref,
          revision,
          ownerId: person.id,
          ownerRevision: person.revision,
          start,
          end: end || null,
          confirmed: true,
        });
      }}
    >
      <fieldset
        disabled={busy}
        className="grid min-w-0 grid-cols-1 gap-3 text-sm min-[390px]:grid-cols-2"
        onChangeCapture={() => confirm(false)}
      >
        <div className="min-w-0 space-y-1">
          <span>Mostrar desde</span>
          <BrazilianDateInput
            aria-label="Mostrar desde"
            className="pl-2 text-sm"
            required
            value={start}
            max={list.today}
            onValueChange={(day) => {
              setStart(day);
              confirm(false);
            }}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <span>Até (opcional)</span>
          <BrazilianDateInput
            aria-label="Até (opcional)"
            className="pl-2 text-sm"
            value={end}
            min={list.today}
            onValueChange={(day) => {
              setEnd(day);
              confirm(false);
            }}
          />
        </div>
      </fieldset>
      {!dateOK && (
        <p role="alert" className="text-sm text-destructive">
          Informe um período que inclua hoje.
        </p>
      )}
      <div className="space-y-1 text-sm">
        {person.link === "calendar" && (
          <p className="font-medium text-amber-900">
            Quem já tiver o link
            {another.length ? " de " + another.map((i) => i.label).join(", ") : ""} também verá{" "}
            {unit.label}.
          </p>
        )}
        {start && start < list.today && (
          <p className="font-medium text-amber-900">
            Inclui o histórico desde {formatCalendarDate(start)}.
          </p>
        )}
        <p className="text-[var(--admin-muted)]">
          Acesso sem login a datas e canais de reserva, sem dados de hóspedes ou valores. A
          titularidade oficial permanece igual.
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={confirmed && dateOK}
          disabled={busy || !dateOK}
          className="mt-0.5"
          onCheckedChange={(v) => confirm(v === true)}
        />
        <span className="min-w-0 break-words">
          Confirmo que <strong>{person.name}</strong> pode consultar o calendário de{" "}
          <strong>{unit.label}</strong>{" "}
          {end
            ? "de " + formatCalendarDate(start) + " até " + formatCalendarDate(end)
            : "a partir de " + formatCalendarDate(start)}
          .
        </span>
      </label>
      <div className="space-y-1">
        <Button className="w-full" disabled={busy || !dateOK || !confirmed} type="submit">
          <Link2 aria-hidden />
          {busy
            ? "Vinculando…"
            : person.link === "calendar"
              ? "Vincular ao link atual"
              : "Vincular e gerar link"}
        </Button>
        <p className="text-center text-xs text-[var(--admin-muted)]">
          {person.link === "none" && "Link válido por 90 dias. "}Nenhuma mensagem será enviada.
        </p>
      </div>
    </form>
  );
}
