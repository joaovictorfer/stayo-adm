import { MonthPicker } from "@/components/ui/month-picker";
import { CHARGE_SERVICE_PRESETS } from "@/config/charge-services";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Plus,
  ArrowLeft,
  Save,
  Eye,
  Copy,
  Link2,
  Trash2,
  Receipt,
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
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminStatCard,
  AdminStatusBadge,
} from "./AdminPrimitives";
import { ChargeDocument } from "./ChargeDocument";
import { listCharges, chargeOptions, saveCharge, actionCharge } from "@/lib/api/core-client";
import { chargeTotals } from "@/lib/charge-prototype";
import { chargeDraftSchema, type ChargeActionInput } from "@/lib/charge-contract";
import { formatBRL } from "@/lib/money";
import type { StayoCharge } from "@/types/core";
import { toast } from "sonner";
const money = (n: number) => formatBRL(n / 100);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="charge-label">
      <span>{label}</span>
      {children}
    </label>
  );
}
function PropertySelect({
  label,
  value,
  onChange,
  properties,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  properties: { id: string; name: string }[];
}) {
  return (
    <Field label={label}>
      <select
        className="admin-input h-11 w-full px-3"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Avulsa · sem imóvel</option>
        {properties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
function Badge({ c }: { c: StayoCharge }) {
  return (
    <AdminStatusBadge
      tone={
        c.status === "cancelled"
          ? "neutral"
          : c.status === "draft"
            ? "neutral"
            : c.due < today()
              ? "danger"
              : "info"
      }
    >
      {c.status === "draft"
        ? "Rascunho"
        : c.status === "cancelled"
          ? "Cancelada"
          : c.due < today()
            ? "Vencida"
            : "Em aberto"}
    </AdminStatusBadge>
  );
}
export function ChargesWorkspace({
  mode = "list",
  id,
}: {
  mode?: "list" | "new" | "detail";
  id?: string;
}) {
  const load = useServerFn(listCharges);
  const opts = useServerFn(chargeOptions);
  const save = useServerFn(saveCharge);
  const act = useServerFn(actionCharge);
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["stayo-charges"], queryFn: () => load() });
  const o = useQuery({ queryKey: ["stayo-charge-options"], queryFn: () => opts() });
  const [draft, setDraft] = useState<StayoCharge | null>(null);
  const [editing, setEditing] = useState(mode === "new");
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [propertyFilter, setPropertyFilter] = useState("all");
  const [period, setPeriod] = useState("");
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState<ChargeActionInput["action"] | null>(null);
  const [linkProperty, setLinkProperty] = useState("");
  const [share, setShare] = useState<{ id: string; url: string } | null>(null);
  const current = draft || q.data?.find((c) => c.id === id);
  const properties = o.data?.properties || [];
  function start() {
    const day = today();
    setDraft({
      id: crypto.randomUUID(),
      code: "Novo rascunho",
      revision: 0,
      title: "",
      recipient: "",
      email: "",
      ownerId: null,
      implementationId: null,
      property: null,
      presentedProperty: null,
      due: day,
      issued: day,
      competence: day.slice(0, 7),
      notes: "",
      internalNotes: "",
      items: [{ id: crypto.randomUUID(), description: "", quantity: 1, unitCents: 0 }],
      status: "draft",
      paymentStatus: "pending",
      history: [],
      linkExpiresAt: null,
      linkRevoked: false,
    });
  }
  function patch(p: Partial<StayoCharge>) {
    if (current) setDraft({ ...current, ...p });
  }
  async function persist() {
    if (!current || busy) return;
    setError("");
    const input = {
      id: current.id,
      revision: current.revision,
      title: current.title,
      recipient: current.recipient,
      email: current.email,
      ownerId: current.ownerId,
      implementationId: current.implementationId,
      due: current.due,
      competence: current.competence,
      notes: current.notes,
      internalNotes: current.internalNotes,
      items: current.items,
    };
    const parsed = chargeDraftSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || "Confira os campos.");
      return;
    }
    setBusy(true);
    try {
      const c = await save({ data: parsed.data });
      setDraft(null);
      setEditing(false);
      await q.refetch();
      await navigate({ to: "/financeiro/cobrancas/$id", params: { id: c.id } });
      toast.success("Rascunho salvo");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar.");
    } finally {
      setBusy(false);
    }
  }
  async function action() {
    if (!current || !confirm || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await act({
        data: {
          id: current.id,
          revision: current.revision,
          action: confirm,
          ...(confirm === "link" ? { implementationId: linkProperty || null } : {}),
        },
      });
      setDraft(null);
      await q.refetch();
      if (result.token)
        setShare({ id: current.id, url: `${window.location.origin}/cobranca/${result.token}` });
      else if (confirm !== "link") setShare(null);
      setConfirm(null);
      toast.success("Cobrança atualizada");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível atualizar.");
    } finally {
      setBusy(false);
    }
  }
  const rows = (q.data || []).filter(
    (c) =>
      `${c.title} ${c.recipient} ${c.code} ${c.property || ""}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (filter === "all" || c.status === filter) &&
      (propertyFilter === "all" ||
        (propertyFilter === "none"
          ? !c.implementationId
          : c.implementationId === propertyFilter)) &&
      (!period || c.competence === period),
  );
  const total = (p: (c: StayoCharge) => boolean) =>
    rows.filter(p).reduce((s, c) => s + chargeTotals(c.items).subtotal, 0);
  return (
    <div className="charge-workspace">
      <AdminPageHeader
        eyebrow="Financeiro"
        title={
          mode === "list"
            ? "Cobranças"
            : editing
              ? "Cadastro da cobrança"
              : current?.code || "Cobrança"
        }
        actions={
          mode === "list" ? (
            <Button asChild>
              <Link to="/financeiro/cobrancas/nova">
                <Plus />
                Nova cobrança
              </Link>
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link to="/financeiro/cobrancas">
                <ArrowLeft />
                Voltar às cobranças
              </Link>
            </Button>
          )
        }
      />
      <div className="charge-demo-bar">
        <Receipt size={16} />
        <span>Demonstrativos de serviços · pagamento aguardando conexão Pagar.me.</span>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm mb-4">
          {error}
        </p>
      )}
      {q.isPending ? (
        <div className="charge-skeleton" aria-label="Carregando cobranças">
          <div />
          <div />
          <div />
        </div>
      ) : q.isError ? (
        <AdminEmptyState
          title="Acesso restrito ou consulta indisponível"
          description="Apenas a equipe financeira autorizada pode acessar estas cobranças."
          action={<Button onClick={() => q.refetch()}>Tentar novamente</Button>}
        />
      ) : mode === "list" ? (
        <>
          <div className="charge-stats">
            <AdminStatCard
              icon={Wallet}
              label="Em aberto"
              value={money(total((c) => c.status === "open"))}
              tone="info"
            />
            <AdminStatCard icon={CheckCircle2} label="Recebido" value="—" tone="success" />
            <AdminStatCard
              icon={Clock}
              label="Vencido"
              value={money(total((c) => c.status === "open" && c.due < today()))}
              tone="warning"
            />
          </div>
          <div className="charge-filters">
            <Field label="Buscar">
              <Input
                aria-label="Buscar cobranças"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Código, cliente ou serviço"
              />
            </Field>
            <Field label="Imóvel">
              <select
                className="admin-input h-11 px-3"
                value={propertyFilter}
                onChange={(e) => setPropertyFilter(e.target.value)}
                aria-label="Filtrar imóvel"
              >
                <option value="all">Todos os imóveis</option>
                <option value="none">Avulsas</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Situação">
              <select
                className="admin-input h-11 px-3"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label="Situação"
              >
                <option value="all">Todas</option>
                <option value="draft">Rascunhos</option>
                <option value="open">Em aberto</option>
                <option value="cancelled">Canceladas</option>
              </select>
            </Field>
            <Field label="Competência">
              <MonthPicker aria-label="Competência" value={period} onValueChange={setPeriod} />
            </Field>
          </div>
          <div className="charge-list-heading">
            <h2>Cobranças</h2>
            <span>{rows.length} registros</span>
          </div>
          {!rows.length ? (
            <AdminEmptyState title="Nenhuma cobrança encontrada" />
          ) : (
            <div className="charge-list">
              {rows.map((c) => (
                <Button asChild variant="ghost" className="charge-row" key={c.id}>
                  <Link to="/financeiro/cobrancas/$id" params={{ id: c.id }}>
                    <span className="charge-row-icon">
                      <Receipt />
                    </span>
                    <span className="charge-row-main">
                      <span>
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
                      <Badge c={c} />
                    </span>
                  </Link>
                </Button>
              ))}
            </div>
          )}
        </>
      ) : mode === "new" && !draft ? (
        <Button onClick={start}>
          <Plus />
          Iniciar cadastro avulso
        </Button>
      ) : !current ? (
        <AdminEmptyState title="Cobrança não encontrada" />
      ) : editing ? (
        <>
          <div className="charge-steps">
            {["Destinatário", "Itens", "Revisão"].map((s, i) => (
              <div key={s} className={step === i ? "is-active" : ""}>
                <span>{i + 1}</span>
                {s}
              </div>
            ))}
          </div>
          <div className="charge-editor">
            <main>
              <section className="charge-form-section">
                {step === 0 ? (
                  <>
                    <h2>Dados da cobrança</h2>
                    <Field label="Título">
                      <Input
                        aria-label="Título"
                        maxLength={160}
                        value={current.title}
                        onChange={(e) => patch({ title: e.target.value })}
                      />
                    </Field>
                    <Field label="Proprietário cadastrado · opcional">
                      <select
                        aria-label="Proprietário cadastrado"
                        className="admin-input h-11 px-3"
                        value={current.ownerId || ""}
                        onChange={(e) => {
                          const owner = o.data?.owners.find((v) => v.id === e.target.value);
                          patch({
                            ownerId: owner?.id || null,
                            ...(owner ? { recipient: owner.name, email: owner.email || "" } : {}),
                          });
                        }}
                      >
                        <option value="">Destinatário avulso</option>
                        {o.data?.owners.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Destinatário">
                      <Input
                        aria-label="Destinatário"
                        maxLength={160}
                        value={current.recipient}
                        onChange={(e) => patch({ recipient: e.target.value, ownerId: null })}
                      />
                    </Field>
                    <Field label="E-mail · opcional">
                      <Input
                        type="email"
                        aria-label="E-mail"
                        value={current.email}
                        onChange={(e) => patch({ email: e.target.value })}
                      />
                    </Field>
                    <PropertySelect
                      label="Vincular imóvel · opcional"
                      properties={properties}
                      value={current.implementationId || ""}
                      onChange={(v) =>
                        patch({
                          implementationId: v || null,
                          property: properties.find((p) => p.id === v)?.name || null,
                        })
                      }
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Vencimento">
                        <Input
                          type="date"
                          aria-label="Vencimento"
                          value={current.due}
                          onChange={(e) => patch({ due: e.target.value })}
                        />
                      </Field>
                      <Field label="Competência">
                        <MonthPicker
                          aria-label="Competência da cobrança"
                          value={current.competence}
                          onValueChange={(competence) => patch({ competence })}
                          required
                        />
                      </Field>
                    </div>
                  </>
                ) : step === 1 ? (
                  <>
                    <h2>Serviços e valores</h2>
                    <div className="flex flex-wrap gap-2" aria-label="Serviços padrão">
                      {CHARGE_SERVICE_PRESETS.map((sv, k) => (
                        <Button
                          key={k}
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={current.items.length >= 50}
                          onClick={() => {
                            const empty = current.items.find(
                              (it) => !it.description.trim() && it.unitCents === 0,
                            );
                            patch({
                              items: empty
                                ? current.items.map((it) =>
                                    it.id === empty.id
                                      ? {
                                          ...it,
                                          description: sv.description,
                                          unitCents: sv.unitCents,
                                        }
                                      : it,
                                  )
                                : [
                                    ...current.items,
                                    {
                                      id: crypto.randomUUID(),
                                      description: sv.description,
                                      quantity: 1,
                                      unitCents: sv.unitCents,
                                    },
                                  ],
                            });
                          }}
                        >
                          <Plus />
                          {sv.description} · {money(sv.unitCents)}
                        </Button>
                      ))}
                    </div>
                    {current.items.map((item, i) => (
                      <div key={item.id} className="charge-item-editor">
                        <Field label={`Descrição do item ${i + 1}`}>
                          <Input
                            aria-label={`Descrição do item ${i + 1}`}
                            value={item.description}
                            maxLength={250}
                            onChange={(e) =>
                              patch({
                                items: current.items.map((it) =>
                                  it.id === item.id ? { ...it, description: e.target.value } : it,
                                ),
                              })
                            }
                          />
                        </Field>
                        <Field label="Qtd.">
                          <Input
                            aria-label={`Quantidade do item ${i + 1}`}
                            type="number"
                            min={1}
                            max={999}
                            value={item.quantity}
                            onChange={(e) =>
                              patch({
                                items: current.items.map((it) =>
                                  it.id === item.id
                                    ? {
                                        ...it,
                                        quantity: Math.max(
                                          1,
                                          Math.min(999, Math.round(Number(e.target.value) || 1)),
                                        ),
                                      }
                                    : it,
                                ),
                              })
                            }
                          />
                        </Field>
                        <Field label="Unitário · R$">
                          <MoneyCentsInput
                            aria-label={`Valor do item ${i + 1}`}
                            cents={item.unitCents}
                            onCentsChange={(c) =>
                              patch({
                                items: current.items.map((it) =>
                                  it.id === item.id
                                    ? { ...it, unitCents: Math.min(100000000, c) }
                                    : it,
                                ),
                              })
                            }
                          />
                        </Field>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Remover item"
                          aria-label={`Remover item ${i + 1}`}
                          disabled={current.items.length === 1}
                          onClick={() =>
                            patch({ items: current.items.filter((it) => it.id !== item.id) })
                          }
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                    <Button
                      variant="outline"
                      disabled={current.items.length >= 50}
                      onClick={() =>
                        patch({
                          items: [
                            ...current.items,
                            { id: crypto.randomUUID(), description: "", quantity: 1, unitCents: 0 },
                          ],
                        })
                      }
                    >
                      <Plus />
                      Adicionar item
                    </Button>
                    <Field label="Observação ao cliente">
                      <Textarea
                        aria-label="Observação ao cliente"
                        maxLength={1000}
                        value={current.notes}
                        onChange={(e) => patch({ notes: e.target.value })}
                      />
                    </Field>
                    <Field label="Nota interna · somente equipe">
                      <Textarea
                        aria-label="Nota interna"
                        maxLength={1000}
                        value={current.internalNotes}
                        onChange={(e) => patch({ internalNotes: e.target.value })}
                      />
                    </Field>
                  </>
                ) : (
                  <>
                    <h2>Revisar cobrança</h2>
                    <dl className="charge-detail-fields">
                      <div>
                        <dt>Destinatário</dt>
                        <dd>{current.recipient}</dd>
                      </div>
                      <div>
                        <dt>Imóvel</dt>
                        <dd>{current.property || "Avulsa"}</dd>
                      </div>
                    </dl>
                    {current.items.map((i) => (
                      <div className="charge-review-item" key={i.id}>
                        <span>
                          {i.quantity} × {i.description}
                        </span>
                        <strong>{money(i.quantity * i.unitCents)}</strong>
                      </div>
                    ))}
                  </>
                )}
              </section>
              <div className="charge-form-actions">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setStep(Math.max(0, step - 1))}
                >
                  Voltar
                </Button>
                {step < 2 ? (
                  <Button
                    onClick={() => {
                      if (
                        step === 0 &&
                        (!current.title.trim() || !current.recipient.trim() || !current.due)
                      ) {
                        setError("Preencha título, destinatário e vencimento.");
                        return;
                      }
                      if (
                        step === 1 &&
                        current.items.some((i) => !i.description.trim() || i.unitCents < 1)
                      ) {
                        setError("Informe descrição e valor dos itens.");
                        return;
                      }
                      setError("");
                      setStep(step + 1);
                    }}
                  >
                    Continuar
                  </Button>
                ) : (
                  <Button disabled={busy} onClick={persist}>
                    <Save />
                    {busy ? "Salvando…" : "Salvar rascunho"}
                  </Button>
                )}
              </div>
            </main>
            <aside className="charge-summary">
              <span className="charge-eyebrow">Resumo</span>
              <h2>{current.title || "Nova cobrança"}</h2>
              <p>{current.property || "Avulsa"}</p>
              <div>
                <span>Subtotal / Pix</span>
                <strong>{money(chargeTotals(current.items).pix)}</strong>
              </div>
              <div>
                <span>Cartão +5%</span>
                <strong>{money(chargeTotals(current.items).card)}</strong>
              </div>
            </aside>
          </div>
        </>
      ) : (
        <div className="charge-detail-layout">
          <main>
            <Badge c={current} />
            <h2 className="text-2xl mt-4">{current.title}</h2>
            <strong className="charge-detail-value">
              {money(chargeTotals(current.items).subtotal)}
            </strong>
            <dl className="charge-detail-fields">
              <div>
                <dt>Destinatário</dt>
                <dd>{current.recipient}</dd>
              </div>
              <div>
                <dt>Vínculo administrativo</dt>
                <dd>{current.property || "Avulsa · sem imóvel"}</dd>
              </div>
              <div>
                <dt>Vencimento</dt>
                <dd>{current.due.split("-").reverse().join("/")}</dd>
              </div>
            </dl>
            <section className="charge-form-section">
              <h2>Itens</h2>
              {current.items.map((i) => (
                <div key={i.id} className="charge-review-item">
                  <span>
                    {i.quantity} × {i.description}
                  </span>
                  <strong>{money(i.quantity * i.unitCents)}</strong>
                </div>
              ))}
            </section>
            {current.internalNotes && (
              <section className="charge-form-section">
                <h2>Nota interna</h2>
                <p>{current.internalNotes}</p>
              </section>
            )}
            <section className="charge-form-section">
              <h2>Histórico</h2>
              <ol className="charge-history">
                {current.history.map((e, i) => (
                  <li key={i}>
                    <span />
                    {e}
                  </li>
                ))}
              </ol>
            </section>
          </main>
          <aside className="charge-detail-actions">
            <Button onClick={() => setPreview(true)}>
              <Eye />
              Pré-visualizar página
            </Button>
            {current.status === "draft" && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDraft(current);
                    setEditing(true);
                    setStep(0);
                  }}
                >
                  Editar rascunho
                </Button>
                <Button disabled={busy} onClick={() => setConfirm("publish")}>
                  Publicar demonstrativo
                </Button>
              </>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setLinkProperty(current.implementationId || "");
                setConfirm("link");
              }}
            >
              <Link2 />
              Vincular imóvel
            </Button>
            {current.status === "open" && (
              <>
                <Button variant="outline" onClick={() => setConfirm("renew")}>
                  Gerar novo link
                </Button>
                <Button
                  variant="outline"
                  disabled={current.linkRevoked}
                  onClick={() => setConfirm("revoke")}
                >
                  Revogar link
                </Button>
              </>
            )}
            {current.status !== "cancelled" && (
              <Button variant="ghost" onClick={() => setConfirm("cancel")}>
                Cancelar cobrança
              </Button>
            )}
            {share?.id === current.id && (
              <>
                <Field label="Link de consulta">
                  <Input aria-label="Link de consulta" readOnly value={share.url} />
                </Field>
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(share.url);
                      toast.success("Link copiado");
                    } catch {
                      toast.error("Selecione e copie o link.");
                    }
                  }}
                >
                  <Copy />
                  Copiar link
                </Button>
                <a className="admin-inline-link" href={share.url} target="_blank" rel="noreferrer">
                  Abrir demonstrativo
                </a>
              </>
            )}
            <p className="text-sm text-muted-foreground">
              {current.linkRevoked
                ? "Link revogado."
                : current.linkExpiresAt
                  ? `Link válido até ${new Date(current.linkExpiresAt).toLocaleDateString("pt-BR")}.`
                  : "Nenhum link publicado."}
            </p>
          </aside>
        </div>
      )}
      <Dialog
        open={confirm !== null}
        onOpenChange={(v) => {
          if (!busy && !v) setConfirm(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "link"
                ? "Vincular imóvel"
                : confirm === "publish"
                  ? "Publicar demonstrativo?"
                  : confirm === "renew"
                    ? "Gerar novo link?"
                    : confirm === "revoke"
                      ? "Revogar link?"
                      : "Cancelar cobrança?"}
            </DialogTitle>
            <DialogDescription>
              {confirm === "publish"
                ? "Os valores e o destinatário ficarão bloqueados. O link será somente de consulta, sem pagamento."
                : confirm === "link"
                  ? "O vínculo administrativo não altera o demonstrativo publicado nem seus valores."
                  : "O link anterior ficará indisponível. Esta ação será registrada no histórico."}
            </DialogDescription>
          </DialogHeader>
          {confirm === "link" && (
            <PropertySelect
              label="Imóvel para vínculo"
              value={linkProperty}
              onChange={setLinkProperty}
              properties={properties}
            />
          )}
          <Button disabled={busy} onClick={action}>
            {busy ? "Aguarde…" : "Confirmar"}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Pré-visualização</DialogTitle>
          </DialogHeader>
          {current && (
            <ChargeDocument
              persistent
              charge={{
                ...current,
                presentedProperty:
                  current.status === "draft" ? current.property : current.presentedProperty,
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
