import { ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { propertyLabel } from "@/lib/property-label";
import { matchesPayoutPropertySearch } from "@/lib/payout-properties";
import { payoutDueDate } from "@/lib/payout-closing";
import type { PropertyAudit, AuditState } from "@/lib/payout-audit";
import { PayoutPropertyPhoto, type PayoutProperty } from "@/components/admin/PayoutPropertyPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const labels = {
  import: "Importar",
  review: "Conferir",
  ready: "Prontos",
  paid: "Com baixa",
  empty: "Sem movimento",
};
const states = Object.keys(labels) as AuditState[];

export function PayoutClosingReminder({
  properties,
  month,
  covers,
  audit,
  filter,
  onFilter,
  search,
  onSearch,
  onOpen,
  onBatch,
  onRefresh,
  loading,
  failed,
}: {
  properties: PayoutProperty[];
  month: string;
  covers: Record<string, string>;
  audit: PropertyAudit[] | undefined;
  filter: AuditState | "all";
  onFilter: (f: AuditState | "all") => void;
  search: string;
  onSearch: (q: string) => void;
  onOpen: (id: string) => void;
  onBatch: (ids: string[]) => void;
  onRefresh: () => void;
  loading: boolean;
  failed: boolean;
}) {
  const byId = new Map(
    audit?.map((a) => {
      const doc = a.documentStatus;
      if (!doc || a.state === "paid") return [a.implementationId, a] as const;
      const display: PropertyAudit = {
        ...a,
        state: doc.closed ? "ready" : "review",
        reportReady: false,
        dueDay10: !doc.closed && a.dueDay10,
        flowPending: false,
        balance: doc.balance,
        issues: [doc.label],
      };
      return [a.implementationId, display] as const;
    }),
  );
  const valid =
    !!audit &&
    !failed &&
    properties.length === audit.length &&
    properties.every((p) => byId.has(p.id));
  const list = properties
    .filter((p) => matchesPayoutPropertySearch(p, search))
    .map((p) => ({ p, a: valid ? byId.get(p.id) : undefined }));
  const visible = list
    .filter(({ a }) => !valid || filter === "all" || a?.state === filter)
    .sort(
      (x, y) =>
        states.indexOf(x.a?.state ?? "empty") - states.indexOf(y.a?.state ?? "empty") ||
        propertyLabel(x.p).localeCompare(propertyLabel(y.p), "pt-BR", { numeric: true }),
    );
  const batch = visible.filter(({ a }) => a?.state === "import");
  const ready = visible.filter(({ a }) => a?.reportReady && a.state !== "paid");
  const count = (state: AuditState) => list.filter(({ a }) => a?.state === state).length;
  const due = list.filter(({ a }) => a?.dueDay10 && a.state !== "paid").length;
  return (
    <section className="pa-list" aria-label="Fechamento por imóvel">
      <div className="pa-head">
        <div className="payout-catalog-search">
          <Search aria-hidden="true" />
          <Input
            aria-label="Pesquisar imóveis"
            placeholder="Imóvel, unidade ou código"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
          {search && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Limpar pesquisa"
              onClick={() => onSearch("")}
            >
              <X />
            </Button>
          )}
        </div>
        <Button variant="outline" disabled={loading} onClick={onRefresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          {loading ? "Conferindo…" : "Conferir de novo"}
        </Button>
      </div>
      {!valid && !loading && (
        <p className="pa-warning" role="alert">
          Conferência indisponível. Atualize antes de fechar o mês.
        </p>
      )}
      {valid && (
        <div className="pa-tabs" role="group" aria-label="Filtrar fechamento">
          <button type="button" aria-pressed={filter === "all"} onClick={() => onFilter("all")}>
            Todos <b>{list.length}</b>
          </button>
          {states.map((k) => (
            <button type="button" key={k} aria-pressed={filter === k} onClick={() => onFilter(k)}>
              {labels[k]} <b>{count(k)}</b>
            </button>
          ))}
        </div>
      )}
      {valid && (
        <div className="pa-tools">
          <span>
            {due
              ? due + " até " + payoutDueDate(month).split("-").reverse().join("/")
              : "Sem prazo para o dia 10"}
          </span>
          {!!batch.length && (
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => onBatch(batch.map(({ p }) => p.id))}
            >
              Revisar importação ({batch.reduce((n, { a }) => n + (a?.missing ?? 0), 0)})
            </Button>
          )}
          {!!ready.length && (
            <Button
              size="sm"
              disabled={loading}
              onClick={() => onBatch(ready.map(({ p }) => p.id))}
            >
              Preparar relatórios ({ready.length})
            </Button>
          )}
        </div>
      )}
      {valid && !loading && !visible.length && (
        <p className="p-5 text-center text-sm text-muted-foreground">
          {properties.length ? "Nenhum imóvel neste filtro" : "Nenhum imóvel com vínculo conferido"}
        </p>
      )}
      {visible.map(({ p, a }) => {
        const name = propertyLabel(p);
        const details =
          a?.issues[0] ??
          (a?.state === "ready"
            ? "Conferido"
            : a?.state === "paid"
              ? "Baixa registrada"
              : a?.state === "empty"
                ? "Sem movimento"
                : loading
                  ? "Conferindo…"
                  : "Sem conferência");
        return (
          <button
            key={p.id}
            type="button"
            className="pa-row"
            onClick={() => onOpen(p.id)}
            aria-label={"Abrir relatório de " + name}
          >
            <PayoutPropertyPhoto name={name} url={covers[p.id]} />
            <span className="pa-property">
              <strong>{name}</strong>
              <small>
                {a
                  ? a.matched +
                    " de " +
                    a.expected +
                    " no ADM" +
                    (a.manual ? " · " + a.manual + " ajuste(s)" : "")
                  : p.code}
              </small>
            </span>
            <span className="pa-state" data-state={a?.state}>
              {details}
              {a && a.issues.length > 1 ? " +" + (a.issues.length - 1) : ""}
            </span>
            <span className="pa-balance">
              {a?.balance == null ? (
                a?.state === "empty" ? (
                  "—"
                ) : (
                  "A apurar"
                )
              ) : (
                <>
                  <strong>{money.format(Math.abs(a.balance) / 100)}</strong>
                  <small>
                    {a.flowPending
                      ? "Estimativa"
                      : a.balance < 0
                        ? "A compensar"
                        : a.balance > 0
                          ? "A repassar"
                          : "Sem saldo"}
                  </small>
                </>
              )}
            </span>
            <ChevronRight aria-hidden="true" size={16} />
          </button>
        );
      })}
    </section>
  );
}
