import { MonthPicker } from "@/components/ui/month-picker";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  Link2,
  Plus,
  Receipt,
  Search,
  Trash2,
  Wallet,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput, MoneyCentsInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatCard,
  AdminStatusBadge,
} from "./AdminPrimitives";
import { FinanceiroPrototypeNav } from "./FinanceiroPrototypeNav";
import { ChargeDocument } from "./ChargeDocument";
import {
  canCancelCharge,
  canEditCharge,
  chargeTotals,
  demoProperties,
  isOverdue,
  linkDemoProperty,
  makeDemoCharges,
  newDemoCharge,
  type DemoCharge,
  documentStates,
  type DocumentState,
} from "@/lib/charge-prototype";
import { formatBRL } from "@/lib/money";

type View = "list" | "edit" | "detail" | "preview";
type ListState = "normal" | "loading" | "empty" | "error" | "restricted";
const money = (cents: number) => formatBRL(cents / 100);
const TODAY = "2026-10-21";
function ChargeBadge({ charge }: { charge: DemoCharge }) {
  return (
    <AdminStatusBadge
      tone={
        charge.status === "paid"
          ? "success"
          : isOverdue(charge, TODAY)
            ? "danger"
            : charge.status === "open"
              ? "info"
              : "neutral"
      }
    >
      {charge.status === "paid"
        ? "Paga"
        : charge.status === "draft"
          ? "Rascunho"
          : charge.status === "cancelled"
            ? "Cancelada"
            : isOverdue(charge, TODAY)
              ? "Vencida"
              : "Em aberto"}
    </AdminStatusBadge>
  );
}
function Selector({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="charge-label">
      <span>{label}</span>
      <select
        aria-label={label}
        className="admin-input h-11 min-w-0 w-full px-3 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ChargesPrototype() {
  const [charges, setCharges] = useState(makeDemoCharges);
  const [view, setView] = useState<View>("list");
  const [selected, setSelected] = useState<DemoCharge | null>(null);
  const [step, setStep] = useState(0);
  const [query, setQuery] = useState("");
  const [property, setProperty] = useState("all");
  const [status, setStatus] = useState("all");
  const [period, setPeriod] = useState("2026-10");
  const [listState, setListState] = useState<ListState>("normal");
  const [docState, setDocState] = useState<DocumentState>("normal");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkProperty, setLinkProperty] = useState("");
  const [confirm, setConfirm] = useState<"publish" | "cancel" | null>(null);
  const [error, setError] = useState("");
  function store(charge: DemoCharge) {
    setCharges((rows) =>
      rows.some((c) => c.id === charge.id)
        ? rows.map((c) => (c.id === charge.id ? charge : c))
        : [charge, ...rows],
    );
    setSelected(charge);
  }
  function patch(values: Partial<DemoCharge>) {
    setSelected((c) => (c ? { ...c, ...values } : c));
  }
  function open(charge: DemoCharge, next: View = "detail") {
    setSelected(charge);
    setView(next);
    setError("");
    setStep(0);
    setDocState("normal");
  }
  const filtered = charges.filter(
    (c) =>
      (property === "all" || (property === "none" ? !c.property : c.property === property)) &&
      (!period || c.competence === period) &&
      (status === "all" || (status === "overdue" ? isOverdue(c, TODAY) : c.status === status)) &&
      `${c.code} ${c.recipient} ${c.title} ${c.property || ""}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  const scoped = listState === "empty" ? [] : filtered;
  const sum = (predicate: (charge: DemoCharge) => boolean) =>
    scoped.filter(predicate).reduce((total, c) => total + chargeTotals(c.items).subtotal, 0);
  function advance() {
    if (!selected) return;
    if (
      step === 0 &&
      (!selected.recipient.trim() ||
        !selected.title.trim() ||
        !selected.due ||
        (selected.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(selected.email)))
    ) {
      setError("Preencha título, destinatário, vencimento e um e-mail válido, se informado.");
      return;
    }
    if (
      step === 1 &&
      (selected.items.length === 0 ||
        selected.items.some((i) => !i.description.trim() || i.unitCents <= 0))
    ) {
      setError("Informe descrição e valor em todos os itens.");
      return;
    }
    setError("");
    setStep((s) => s + 1);
  }
  return (
    <div className="charge-workspace">
      <FinanceiroPrototypeNav />
      <AdminPageHeader
        eyebrow="Financeiro · Fase 1"
        title={
          view === "list"
            ? "Cobranças"
            : view === "edit"
              ? "Nova cobrança"
              : view === "preview"
                ? "Página do destinatário"
                : selected?.code || "Cobrança"
        }
        actions={
          view === "list" ? (
            <Button onClick={() => open(newDemoCharge(charges.length + 1), "edit")}>
              <Plus />
              Nova cobrança
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                setView(view === "preview" ? "detail" : "list");
                setError("");
              }}
            >
              <ArrowLeft />
              {view === "preview" ? "Voltar ao detalhe" : "Voltar às cobranças"}
            </Button>
          )
        }
      />
      <div className="charge-demo-bar">
        <Receipt size={16} />
        <span>
          <strong>Demonstração</strong> · dados fictícios, sem salvamento permanente ou pagamentos
          reais.
        </span>
      </div>
      {view === "list" ? (
        <>
          <div className="charge-stats">
            <AdminStatCard
              icon={Wallet}
              label="Em aberto"
              value={
                listState === "loading"
                  ? "…"
                  : listState === "error" || listState === "restricted"
                    ? "—"
                    : money(sum((c) => c.status === "open"))
              }
              tone="info"
            />
            <AdminStatCard
              icon={CheckCircle2}
              label="Recebido · demonstração"
              value={
                listState === "loading"
                  ? "…"
                  : listState === "error" || listState === "restricted"
                    ? "—"
                    : money(sum((c) => c.status === "paid"))
              }
              tone="success"
            />
            <AdminStatCard
              icon={Clock}
              label="Vencido"
              value={
                listState === "loading"
                  ? "…"
                  : listState === "error" || listState === "restricted"
                    ? "—"
                    : money(sum((c) => isOverdue(c, TODAY)))
              }
              tone="warning"
            />
          </div>
          <div className="charge-filters">
            <label className="charge-label">
              <span>Buscar</span>
              <div className="relative">
                <Search size={16} className="absolute left-3 top-3.5 text-muted-foreground" />
                <Input
                  className="h-11 pl-9"
                  aria-label="Buscar cobranças"
                  placeholder="Código, cliente ou serviço"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </label>
            <Selector
              label="Imóvel"
              value={property}
              onChange={setProperty}
              options={[
                { value: "all", label: "Todos os imóveis" },
                { value: "none", label: "Avulsas" },
                ...demoProperties.map((p) => ({ value: p, label: p })),
              ]}
            />
            <Selector
              label="Situação"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "Todas" },
                { value: "draft", label: "Rascunho" },
                { value: "open", label: "Em aberto" },
                { value: "overdue", label: "Vencida" },
                { value: "paid", label: "Paga" },
                { value: "cancelled", label: "Cancelada" },
              ]}
            />
            <label className="charge-label">
              <span>Competência</span>
              <MonthPicker
                aria-label="Competência"
                className="h-11"
                value={period}
                onValueChange={setPeriod}
              />
            </label>
          </div>
          <div className="charge-list-heading">
            <h2>Cobranças do período</h2>
            <span>{scoped.length} registros fictícios</span>
          </div>
          {listState === "loading" ? (
            <div className="charge-skeleton" role="status" aria-label="Carregando cobranças">
              <div />
              <div />
              <div />
            </div>
          ) : listState === "restricted" ? (
            <AdminEmptyState
              title="Acesso restrito"
              description="Seu papel não permite consultar cobranças."
            />
          ) : listState === "error" ? (
            <AdminEmptyState
              title="Não foi possível carregar"
              action={
                <Button variant="outline" onClick={() => setListState("normal")}>
                  Tentar novamente
                </Button>
              }
            />
          ) : scoped.length === 0 ? (
            <AdminEmptyState
              title="Nenhuma cobrança encontrada"
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setProperty("all");
                    setStatus("all");
                    setPeriod("2026-10");
                    setListState("normal");
                  }}
                >
                  Limpar filtros
                </Button>
              }
            />
          ) : (
            <div className="charge-list">
              {scoped.map((c) => (
                <Button variant="ghost" key={c.id} className="charge-row" onClick={() => open(c)}>
                  <span className="charge-row-icon">
                    <Receipt />
                  </span>
                  <span className="charge-row-main">
                    <span className="charge-row-code">
                      {c.code} · {c.recipient}
                    </span>
                    <strong>{c.title}</strong>
                    <span>{c.property || "Avulsa · sem imóvel"}</span>
                  </span>
                  <span className="charge-row-due">
                    <small>Vencimento</small>
                    {c.due.split("-").reverse().join("/")}
                  </span>
                  <span className="charge-row-amount">
                    <strong>{money(chargeTotals(c.items).subtotal)}</strong>
                    <ChargeBadge charge={c} />
                  </span>
                  <ChevronRight className="charge-row-arrow" />
                </Button>
              ))}
            </div>
          )}
          <div className="charge-demo-tools">
            <Selector
              label="Estado da central · demonstração"
              value={listState}
              onChange={(v) => setListState(v as ListState)}
              options={[
                { value: "normal", label: "Normal" },
                { value: "loading", label: "Carregando" },
                { value: "empty", label: "Vazio" },
                { value: "error", label: "Erro" },
                { value: "restricted", label: "Acesso restrito" },
              ]}
            />
          </div>
        </>
      ) : (
        selected && (
          <>
            {view === "edit" ? (
              <>
                <div className="charge-steps">
                  {["Destinatário", "Itens", "Revisão"].map((label, i) => (
                    <div className={step === i ? "is-active" : ""} key={label}>
                      <span>{i < step ? <Check size={14} /> : i + 1}</span>
                      {label}
                    </div>
                  ))}
                </div>
                <div className="charge-editor">
                  <main>
                    {step === 0 && (
                      <section className="charge-form-section">
                        <h2>Dados da cobrança</h2>
                        <label className="charge-label">
                          <span>Título</span>
                          <Input
                            aria-label="Título"
                            value={selected.title}
                            maxLength={160}
                            onChange={(e) => patch({ title: e.target.value })}
                            placeholder="Ex.: Limpeza pós-hospedagem"
                          />
                        </label>
                        <label className="charge-label">
                          <span>Destinatário</span>
                          <Input
                            aria-label="Destinatário"
                            value={selected.recipient}
                            maxLength={160}
                            onChange={(e) => patch({ recipient: e.target.value })}
                            placeholder="Nome do cliente"
                          />
                        </label>
                        <label className="charge-label">
                          <span>E-mail · opcional</span>
                          <Input
                            type="email"
                            aria-label="E-mail"
                            value={selected.email}
                            onChange={(e) => patch({ email: e.target.value })}
                          />
                        </label>
                        <Selector
                          label="Vincular imóvel · opcional"
                          value={selected.property || ""}
                          onChange={(v) =>
                            patch({ property: v || null, presentedProperty: v || null })
                          }
                          options={[
                            { value: "", label: "Avulsa · vincular depois" },
                            ...demoProperties.map((p) => ({ value: p, label: p })),
                          ]}
                        />
                        <div className="grid grid-cols-2 gap-3">
                          <label className="charge-label">
                            <span>Vencimento</span>
                            <Input
                              aria-label="Vencimento"
                              type="date"
                              value={selected.due}
                              onChange={(e) => patch({ due: e.target.value })}
                            />
                          </label>
                          <label className="charge-label">
                            <span>Competência</span>
                            <MonthPicker
                              aria-label="Competência da cobrança"
                              value={selected.competence}
                              onValueChange={(competence) => patch({ competence })}
                              required
                            />
                          </label>
                        </div>
                      </section>
                    )}
                    {step === 1 && (
                      <section className="charge-form-section">
                        <h2>Serviços e valores</h2>
                        {selected.items.map((item, i) => (
                          <div className="charge-item-editor" key={item.id}>
                            <label className="charge-label charge-item-description">
                              <span>Descrição do item {i + 1}</span>
                              <Input
                                aria-label={`Descrição do item ${i + 1}`}
                                maxLength={250}
                                value={item.description}
                                onChange={(e) =>
                                  patch({
                                    items: selected.items.map((it) =>
                                      it.id === item.id
                                        ? { ...it, description: e.target.value }
                                        : it,
                                    ),
                                  })
                                }
                              />
                            </label>
                            <label className="charge-label">
                              <span>Qtd.</span>
                              <Input
                                aria-label={`Quantidade do item ${i + 1}`}
                                type="number"
                                min={1}
                                max={999}
                                value={item.quantity}
                                onChange={(e) =>
                                  patch({
                                    items: selected.items.map((it) =>
                                      it.id === item.id
                                        ? {
                                            ...it,
                                            quantity: Math.max(
                                              1,
                                              Math.min(
                                                999,
                                                Math.round(Number(e.target.value) || 1),
                                              ),
                                            ),
                                          }
                                        : it,
                                    ),
                                  })
                                }
                              />
                            </label>
                            <label className="charge-label">
                              <span>Unitário · R$</span>
                              <MoneyCentsInput
                                aria-label={`Valor do item ${i + 1}`}
                                cents={item.unitCents}
                                onCentsChange={(c) =>
                                  patch({
                                    items: selected.items.map((it) =>
                                      it.id === item.id
                                        ? { ...it, unitCents: Math.min(100000000, c) }
                                        : it,
                                    ),
                                  })
                                }
                              />
                            </label>
                            <Button
                              aria-label={`Remover item ${i + 1}`}
                              title="Remover item"
                              variant="ghost"
                              size="icon"
                              disabled={selected.items.length === 1}
                              onClick={() =>
                                patch({ items: selected.items.filter((it) => it.id !== item.id) })
                              }
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        ))}
                        <Button
                          variant="outline"
                          onClick={() =>
                            patch({
                              items: [
                                ...selected.items,
                                {
                                  id: `item-${Date.now()}`,
                                  description: "",
                                  quantity: 1,
                                  unitCents: 0,
                                },
                              ],
                            })
                          }
                        >
                          <Plus />
                          Adicionar item
                        </Button>
                        <label className="charge-label">
                          <span>Observação ao cliente</span>
                          <Textarea
                            aria-label="Observação ao cliente"
                            value={selected.notes}
                            maxLength={1000}
                            onChange={(e) => patch({ notes: e.target.value })}
                          />
                        </label>
                        <label className="charge-label">
                          <span>Nota interna · somente equipe</span>
                          <Textarea
                            aria-label="Nota interna"
                            value={selected.internalNotes}
                            maxLength={1000}
                            onChange={(e) => patch({ internalNotes: e.target.value })}
                          />
                        </label>
                      </section>
                    )}
                    {step === 2 && (
                      <section className="charge-form-section">
                        <h2>Revisar cobrança</h2>
                        <dl className="charge-detail-fields">
                          <div>
                            <dt>Destinatário</dt>
                            <dd>{selected.recipient}</dd>
                          </div>
                          <div>
                            <dt>Imóvel</dt>
                            <dd>{selected.property || "Avulsa"}</dd>
                          </div>
                          <div>
                            <dt>Título</dt>
                            <dd>{selected.title}</dd>
                          </div>
                        </dl>
                        {selected.items.map((i) => (
                          <div key={i.id} className="charge-review-item">
                            <span>
                              {i.quantity} × {i.description}
                            </span>
                            <strong>{money(i.unitCents * i.quantity)}</strong>
                          </div>
                        ))}
                        <p className="text-sm text-muted-foreground">
                          Pagar.me não conectado. O rascunho permanece apenas nesta demonstração.
                        </p>
                      </section>
                    )}
                    {error && (
                      <p role="alert" className="text-sm text-destructive mt-3">
                        {error}
                      </p>
                    )}
                    <div className="charge-form-actions">
                      <Button
                        variant="outline"
                        onClick={() => (step ? setStep((s) => s - 1) : setView("list"))}
                      >
                        <ArrowLeft />
                        {step ? "Voltar" : "Cancelar"}
                      </Button>
                      {step < 2 ? (
                        <Button onClick={advance}>
                          Continuar
                          <ArrowRight />
                        </Button>
                      ) : (
                        <Button
                          onClick={() => {
                            store(selected);
                            setView("detail");
                          }}
                        >
                          Salvar rascunho · demo
                          <Check />
                        </Button>
                      )}
                    </div>
                  </main>
                  <aside className="charge-summary">
                    <span className="charge-eyebrow">Resumo da cobrança</span>
                    <h2>{selected.title || "Nova cobrança"}</h2>
                    <p>{selected.property || "Avulsa"}</p>
                    <div>
                      <span>Subtotal</span>
                      <strong>{money(chargeTotals(selected.items).subtotal)}</strong>
                    </div>
                    <div>
                      <span>Pix</span>
                      <strong>{money(chargeTotals(selected.items).pix)}</strong>
                    </div>
                    <div>
                      <span>Cartão +5%</span>
                      <strong>{money(chargeTotals(selected.items).card)}</strong>
                    </div>
                    <small>Sem pagamento real nesta fase.</small>
                  </aside>
                </div>
              </>
            ) : view === "preview" ? (
              <>
                <div className="charge-preview-controls">
                  <Selector
                    label="Estado do pagamento · demonstração"
                    value={docState}
                    onChange={(v) => setDocState(v as DocumentState)}
                    options={documentStates}
                  />
                </div>
                <div className="charge-preview-wrap">
                  <ChargeDocument
                    key={selected.id}
                    charge={selected}
                    state={docState}
                    onReset={() => setDocState("normal")}
                  />
                </div>
              </>
            ) : (
              <div className="charge-detail-layout">
                <main>
                  <div className="charge-detail-top">
                    <ChargeBadge charge={selected} />
                    <h2>{selected.title}</h2>
                    <strong className="charge-detail-value">
                      {money(chargeTotals(selected.items).subtotal)}
                    </strong>
                  </div>
                  <dl className="charge-detail-fields">
                    <div>
                      <dt>Destinatário</dt>
                      <dd>{selected.recipient}</dd>
                    </div>
                    <div>
                      <dt>Vínculo administrativo</dt>
                      <dd>{selected.property || "Avulsa · sem imóvel"}</dd>
                    </div>
                    <div>
                      <dt>Vencimento</dt>
                      <dd>{selected.due.split("-").reverse().join("/")}</dd>
                    </div>
                  </dl>
                  <section className="charge-form-section">
                    <h2>Itens</h2>
                    {selected.items.map((i) => (
                      <div className="charge-review-item" key={i.id}>
                        <span>
                          {i.quantity} × {i.description}
                        </span>
                        <strong>{money(i.unitCents * i.quantity)}</strong>
                      </div>
                    ))}
                  </section>
                  {selected.internalNotes && (
                    <section className="charge-form-section">
                      <h2>Nota interna</h2>
                      <p>{selected.internalNotes}</p>
                    </section>
                  )}
                  <section className="charge-form-section">
                    <h2>Histórico · demonstração</h2>
                    <ol className="charge-history">
                      {selected.history.map((event, i) => (
                        <li key={i}>
                          <span />
                          {event}
                        </li>
                      ))}
                    </ol>
                  </section>
                </main>
                <aside className="charge-detail-actions">
                  <Button
                    onClick={() => {
                      setView("preview");
                      setDocState("normal");
                    }}
                  >
                    <Eye />
                    Pré-visualizar página
                  </Button>
                  {canEditCharge(selected) && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setView("edit");
                        setStep(0);
                      }}
                    >
                      Editar rascunho
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      setLinkProperty(selected.property || "");
                      setLinkOpen(true);
                    }}
                  >
                    <Link2 />
                    Vincular imóvel
                  </Button>
                  {selected.status === "draft" && (
                    <Button variant="outline" onClick={() => setConfirm("publish")}>
                      Publicar · demonstração
                    </Button>
                  )}
                  {canCancelCharge(selected) && (
                    <Button variant="ghost" onClick={() => setConfirm("cancel")}>
                      Cancelar cobrança · demo
                    </Button>
                  )}
                  <p className="text-sm text-muted-foreground">
                    Sem tentativas reais de pagamento. Links pagáveis serão habilitados após
                    conectar a Pagar.me.
                  </p>
                </aside>
              </div>
            )}
          </>
        )
      )}
      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Vincular imóvel</DialogTitle>
            <DialogDescription>
              O vínculo administrativo não altera valores, destinatário ou apresentação publicada.
            </DialogDescription>
          </DialogHeader>
          <Selector
            label="Imóvel para vínculo"
            value={linkProperty}
            onChange={setLinkProperty}
            options={[
              { value: "", label: "Avulsa · sem imóvel" },
              ...demoProperties.map((p) => ({ value: p, label: p })),
            ]}
          />
          <Button
            onClick={() => {
              if (selected) store(linkDemoProperty(selected, linkProperty || null));
              setLinkOpen(false);
            }}
          >
            Salvar vínculo · demonstração
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={confirm !== null}
        onOpenChange={(value) => {
          if (!value) setConfirm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "publish" ? "Publicar demonstração?" : "Cancelar demonstração?"}
            </DialogTitle>
            <DialogDescription>
              {confirm === "publish"
                ? "A revisão ficará bloqueada para edição de valores. Nenhum link pagável será criado."
                : "A página demonstrativa ficará indisponível para pagamento. Não há transação real."}
            </DialogDescription>
          </DialogHeader>
          <Button
            onClick={() => {
              if (selected)
                store({
                  ...selected,
                  status: confirm === "publish" ? "open" : "cancelled",
                  presentedProperty:
                    confirm === "publish" ? selected.property : selected.presentedProperty,
                  history: [
                    ...selected.history,
                    confirm === "publish"
                      ? "Apresentação demonstrativa publicada"
                      : "Cobrança demonstrativa cancelada",
                  ],
                });
              setConfirm(null);
            }}
          >
            Confirmar · demonstração
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
