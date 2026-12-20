import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  ChevronDown,
  Eye,
  EyeOff,
  FileText,
  Pencil,
  UserRound,
  Wallet,
} from "lucide-react";
import { useAuthSession } from "@/lib/auth/session";
import { OwnerPortalAddress } from "../components/admin/OwnerPortalAddress";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { DetailSkeleton, ErrorRows, NotFoundPanel } from "../components/data/ListStates";
import {
  AdminActionButton,
  AdminStatusBadge,
  AdminSection,
  AdminStatCard,
} from "../components/admin/AdminPrimitives";
import { Button } from "../components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { LinkedField } from "../components/patterns/LinkedField";
import { Timeline, type TimelineEntry } from "../components/patterns/Timeline";
import {
  deleteOwnerAttachment,
  getAttachmentSignedUrl,
  isAttachmentsAvailable,
  listOwnerAttachments,
  uploadOwnerAttachment,
} from "../lib/api/attachments";
import { OwnerNotesPanel } from "../components/implantacao/ficha/OwnerNotesPanel";
import { propertyLabel } from "../lib/property-label";
import { ownerPropertyLinks } from "../lib/owner-portfolio";
import {
  adminApi,
  contractsListQuery,
  coreSource,
  ownerOnboardingSubmissionQuery,
  ownerQuery,
  ownerTasksQuery,
  implementationsListQuery,
  payoutsListQuery,
  reservationsListQuery,
  serviceInvoicesListQuery,
} from "../lib/api/queries";
import { formatMoney } from "../lib/format";
import type { OwnerLifecycleStatus, OwnerRecord, OwnerTaskStatus } from "../types/admin";
import type { Contract, Reservation, ServiceInvoice } from "../types/core";
import {
  formatBrazilianDocument,
  formatBrazilianPhone,
  maskDocument,
  maskPixKey,
  ownerAdminEditSchema,
} from "../lib/owner-form-validation";

const lifecycleLabels: Record<OwnerLifecycleStatus, string> = {
  prospect: "Prospect",
  ativo: "Ativo",
  inativo: "Inativo",
};

const panel = "min-w-0 rounded-xl border border-[var(--admin-border)] bg-white p-4 sm:p-5";
const sections = [
  { value: "resumo", label: "Resumo" },
  { value: "documentos", label: "Documentos" },
  { value: "financeiro", label: "Financeiro" },
  { value: "historico", label: "Histórico" },
];

export const Route = createFileRoute("/proprietarios/$id")({
  head: () => ({
    meta: [
      { title: "Detalhe do proprietário — Stayo Admin" },
      { name: "description", content: "Dados de contato de um proprietário Stayo." },
      { property: "og:title", content: "Detalhe do proprietário — Stayo Admin" },
      { property: "og:description", content: "Dados de contato de um proprietário Stayo." },
    ],
  }),
  component: OwnerDetailPage,
});

function OwnerDetailPage() {
  const { id } = Route.useParams();
  return <OwnerDetail key={id} id={id} />;
}

function OwnerDetail({ id }: { id: string }) {
  const { profile } = useAuthSession();
  const canCheckGuide =
    profile?.active && (profile.role === "admin" || profile.role === "super_admin");
  const [section, setSection] = useState("resumo");
  const query = useQuery(ownerQuery(id));
  const contractsConnected = coreSource("contracts") === "cloud";
  const payoutsConnected = coreSource("payouts") === "cloud";
  const invoicesConnected = coreSource("serviceInvoices") === "cloud";
  const reservationsConnected = coreSource("reservations") === "cloud";
  const owner = query.data;
  const showHistory = !!owner && section === "historico";
  const showFinance = !!owner && section === "financeiro";
  const contractsQuery = useQuery({
    ...contractsListQuery(),
    enabled: contractsConnected && !!owner && (section === "documentos" || showHistory),
  });
  const payoutsQuery = useQuery({
    ...payoutsListQuery(),
    enabled: payoutsConnected && showFinance,
  });
  const invoicesQuery = useQuery({
    ...serviceInvoicesListQuery(),
    enabled: invoicesConnected && (showFinance || showHistory),
  });
  const reservationsQuery = useQuery({
    ...reservationsListQuery(),
    enabled: reservationsConnected && showHistory,
  });
  const implementationsQuery = useQuery(implementationsListQuery());
  const projects = implementationsQuery.isSuccess ? implementationsQuery.data.data : undefined;
  const implementations = useMemo(
    () => (projects ?? []).filter((item) => item.ownerId === id),
    [projects, id],
  );
  const { confirmed: properties } = useMemo(
    () => ownerPropertyLinks(owner, projects ?? []),
    [owner, projects],
  );
  // Um cadastro enviado para outra implantação não substitui o cadastro mestre.
  const single = implementations.length === 1 ? implementations[0] : null;
  const submissionId =
    owner && single && (!single.coreOwnerId || single.coreOwnerId === owner.coreOwnerId)
      ? single.id
      : "";
  const loadingLinks = implementationsQuery.isPending;
  const linksUnavailable = implementationsQuery.isError;
  const loadingHistory =
    loadingLinks ||
    (contractsConnected && contractsQuery.isPending) ||
    (invoicesConnected && invoicesQuery.isPending) ||
    (reservationsConnected && reservationsQuery.isPending);
  const pendingSources =
    linksUnavailable ||
    !contractsConnected ||
    !invoicesConnected ||
    !reservationsConnected ||
    contractsQuery.isError ||
    invoicesQuery.isError ||
    reservationsQuery.isError;
  const contracts = useMemo(
    () =>
      contractsQuery.isSuccess ? contractsQuery.data.data.filter((c) => c.ownerId === id) : [],
    [contractsQuery.data, contractsQuery.isSuccess, id],
  );
  const payouts = useMemo(
    () => (payoutsQuery.data?.data ?? []).filter((p) => p.ownerId === id),
    [payoutsQuery.data, id],
  );
  const invoices = useMemo(
    () => (invoicesQuery.isSuccess ? invoicesQuery.data.data.filter((i) => i.ownerId === id) : []),
    [invoicesQuery.data, invoicesQuery.isSuccess, id],
  );
  const propertyIds = useMemo(() => new Set(properties.map((p) => p.corePropertyId)), [properties]);
  const reservations = useMemo(
    () =>
      reservationsQuery.isSuccess
        ? reservationsQuery.data.data.filter((r) => propertyIds.has(r.propertyId))
        : [],
    [reservationsQuery.data, reservationsQuery.isSuccess, propertyIds],
  );
  const totalPayouts = payouts.reduce((sum, p) => sum + (p.amount ?? 0), 0);
  const pendingInvoices = invoices.filter((i) => !i.paidAt);
  const totalPendingInvoices = pendingInvoices.reduce((sum, i) => sum + i.total, 0);

  const timeline = useMemo(
    () =>
      showHistory
        ? buildOwnerTimeline({
            contracts,
            invoices,
            reservations,
            entries: implementations.map((item) => ({
              id: item.id,
              label: `Implantação ${item.code} cadastrada`,
              timestamp: item.createdAt,
            })),
          })
        : [],
    [showHistory, contracts, invoices, reservations, implementations],
  );

  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm text-[var(--admin-text)] [overflow-wrap:anywhere]">
      <Link
        to="/proprietarios"
        aria-label="Voltar para proprietários"
        className="inline-flex min-h-9 w-fit items-center gap-2 text-[var(--admin-muted)] hover:text-[var(--admin-primary)]"
      >
        <ArrowLeft size={15} aria-hidden /> Proprietários
      </Link>
      {query.isPending ? (
        <DetailSkeleton />
      ) : query.isError ? (
        <ErrorRows onRetry={() => void query.refetch()} />
      ) : !owner ? (
        <NotFoundPanel message="Proprietário não encontrado" />
      ) : (
        <>
          <header className={`${panel} flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--admin-success-soft)] text-[var(--admin-success)]">
                <UserRound size={21} aria-hidden />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h1 className="text-xl font-semibold tracking-tight text-[var(--admin-primary)] sm:text-2xl">
                    {owner.name || "Proprietário"}
                  </h1>
                  <AdminStatusBadge
                    tone={owner.lifecycleStatus === "ativo" ? "success" : "neutral"}
                  >
                    {lifecycleLabels[owner.lifecycleStatus]}
                  </AdminStatusBadge>
                </div>
                <div className="mt-1 text-[var(--admin-muted)]">
                  {loadingLinks
                    ? "Consultando imóveis…"
                    : linksUnavailable
                      ? "Vínculos indisponíveis"
                      : implementations.length
                        ? implementations.length === 1
                          ? "1 ficha vinculada"
                          : `${implementations.length} fichas vinculadas`
                        : "Sem ficha de implantação"}
                </div>
              </div>
            </div>
            <OwnerPortalAddress key={owner.id} owner={owner} />
          </header>

          <Tabs value={section} onValueChange={setSection} className="min-w-0">
            <TabsList
              aria-label="Ficha do proprietário"
              className="flex w-full justify-between rounded-none border-b border-[var(--admin-border)] bg-transparent p-0 sm:justify-start sm:gap-2"
            >
              {sections.map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="min-h-11 rounded-none border-b-2 border-transparent px-1 text-xs text-[var(--admin-muted)] hover:text-[var(--admin-primary)] focus-visible:ring-inset focus-visible:ring-offset-0 data-[state=active]:border-[var(--admin-success)] data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-[var(--admin-primary)] data-[state=active]:shadow-none sm:px-3 sm:text-sm"
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="resumo" className="mt-4">
              <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
                <div className={panel}>
                  <OwnerContactPanel key={owner.id} owner={owner} />
                  {submissionId && (
                    <SubmittedDetails key={submissionId} implementationId={submissionId} />
                  )}
                </div>
                <AdminSection title="Imóveis e implantações" className={panel}>
                  {loadingLinks ? (
                    <p role="status">Consultando fichas…</p>
                  ) : linksUnavailable ? (
                    <ErrorRows onRetry={() => void implementationsQuery.refetch()} />
                  ) : !implementations.length ? (
                    <p className="text-[var(--admin-muted)]">Nenhuma implantação vinculada.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--admin-border)]">
                      {implementations.map((item) => {
                        const review = item.corePropertyId && !propertyIds.has(item.corePropertyId);
                        return (
                          <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <Link
                                to="/implantacao/$id"
                                params={{ id: item.id }}
                                className="inline-flex min-w-0 items-center gap-2 font-semibold text-[var(--admin-primary)] hover:underline"
                              >
                                <Building2 size={16} aria-hidden className="shrink-0" />
                                {propertyLabel({
                                  nickname: item.nickname,
                                  condominium_name: item.condominiumName,
                                  unit: item.unit,
                                })}
                                <span className="shrink-0 text-xs font-normal text-[var(--admin-muted)]">
                                  {item.code}
                                </span>
                              </Link>
                              {review ? (
                                <AdminStatusBadge tone="warning">
                                  Revisar titularidade
                                </AdminStatusBadge>
                              ) : (
                                <AdminStatusBadge
                                  tone={item.corePropertyId ? "success" : "neutral"}
                                >
                                  {item.corePropertyId
                                    ? "Vinculado no Admin"
                                    : "Sem vínculo com o Guia"}
                                </AdminStatusBadge>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-4 text-xs font-medium text-[var(--admin-primary)]">
                              {canCheckGuide && item.corePropertyId && (
                                <Link
                                  className="inline-flex min-h-9 items-center gap-1 hover:underline"
                                  to="/imoveis/$id"
                                  params={{ id: item.corePropertyId }}
                                >
                                  Conferir calendário do Guia <ArrowUpRight size={14} aria-hidden />
                                </Link>
                              )}
                              <Link
                                className="inline-flex min-h-9 items-center gap-1 hover:underline"
                                to="/implantacao/$id"
                                params={{ id: item.id }}
                                search={{ secao: "proprietario" }}
                              >
                                Links da implantação <ArrowUpRight size={14} aria-hidden />
                              </Link>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </AdminSection>
              </div>
            </TabsContent>
            <TabsContent value="documentos" className="mt-4 space-y-4">
              <AdminSection title="Contratos" className={panel}>
                {!contractsConnected ? (
                  "Consulta de contratos desconectada nesta ficha."
                ) : contractsQuery.isError ? (
                  <ErrorRows onRetry={() => void contractsQuery.refetch()} />
                ) : contractsQuery.isPending ? (
                  <p role="status">Consultando contratos…</p>
                ) : !contracts.length ? (
                  "Nenhum contrato vinculado a este proprietário."
                ) : (
                  <ul className="flex flex-col gap-2">
                    {contracts.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center gap-2">
                        <LinkedField to="/contratos/$id" id={c.id} label={c.code} />
                        <span className="text-[var(--admin-muted)]">{c.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </AdminSection>
              <OwnerAttachmentsPanel ownerId={id} />
            </TabsContent>
            <TabsContent value="financeiro" className="mt-4">
              <AdminSection title="Resumo financeiro" className={panel}>
                {(!invoicesConnected || !payoutsConnected) && (
                  <p className="mb-2 text-sm text-muted-foreground">
                    Dados financeiros sem conexão nesta ficha. Consulte os relatórios em Financeiro.
                  </p>
                )}
                {(invoicesQuery.isError || payoutsQuery.isError) && (
                  <ErrorRows
                    onRetry={() => {
                      if (invoicesQuery.isError) void invoicesQuery.refetch();
                      if (payoutsQuery.isError) void payoutsQuery.refetch();
                    }}
                  />
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <AdminStatCard
                    icon={Wallet}
                    label="Total repassado"
                    value={
                      !payoutsConnected || payoutsQuery.isError
                        ? "—"
                        : payoutsQuery.isPending
                          ? "…"
                          : (formatMoney(totalPayouts) ?? "—")
                    }
                  />
                  <AdminStatCard
                    icon={FileText}
                    label="Faturas pendentes"
                    value={
                      !invoicesConnected || invoicesQuery.isError
                        ? "—"
                        : invoicesQuery.isPending
                          ? "…"
                          : `${pendingInvoices.length} · ${formatMoney(totalPendingInvoices) ?? "—"}`
                    }
                    tone={pendingInvoices.length ? "warning" : "neutral"}
                  />
                </div>
              </AdminSection>
            </TabsContent>
            <TabsContent value="historico" className="mt-4 space-y-4">
              <AdminSection title="Histórico" className={panel}>
                {pendingSources && (
                  <p className="mb-2 text-xs text-muted-foreground">
                    Histórico parcial. Não foi possível consultar todas as fontes.
                  </p>
                )}
                {loadingHistory ? (
                  "Consultando histórico…"
                ) : pendingSources && !timeline.length ? (
                  "Nenhuma atividade nas fontes disponíveis."
                ) : (
                  <Timeline entries={timeline} />
                )}
              </AdminSection>
              <OwnerTasksPanel ownerId={id} />
              <OwnerNotesPanel ownerId={id} />
              <details className={panel}>
                <summary className="cursor-pointer text-sm font-medium">Detalhes técnicos</summary>
                <dl className="mt-3 grid gap-2 text-xs text-[var(--admin-muted)]">
                  <Detail label="ID interno" value={owner.id} />
                  <Detail label="Criado em" value={owner.createdAt} />
                  <Detail label="Atualizado em" value={owner.updatedAt} />
                  {owner.coreOwnerId && <Detail label="Core ID" value={owner.coreOwnerId} />}
                </dl>
              </details>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function buildOwnerTimeline(data: {
  entries: TimelineEntry[];
  contracts: Contract[];
  invoices: ServiceInvoice[];
  reservations: Reservation[];
}): TimelineEntry[] {
  const entries = [...data.entries];

  for (const contract of data.contracts) {
    if (contract.signedAt) {
      entries.push({
        id: `contract-${contract.id}`,
        label: `Contrato ${contract.code} assinado`,
        timestamp: contract.signedAt,
      });
    }
  }

  for (const invoice of data.invoices) {
    if (invoice.issuedAt) {
      entries.push({
        id: `invoice-issued-${invoice.id}`,
        label: `Fatura ${invoice.code} emitida — ${invoice.title}`,
        timestamp: invoice.issuedAt,
      });
    }
    if (invoice.paidAt) {
      entries.push({
        id: `invoice-paid-${invoice.id}`,
        label: `Fatura ${invoice.code} paga`,
        timestamp: invoice.paidAt,
      });
    }
  }

  for (const reservation of data.reservations) {
    entries.push({
      id: `res-${reservation.id}`,
      label: `Reserva ${reservation.externalId ?? reservation.id}: check-in ${reservation.checkin} → check-out ${reservation.checkout}`,
      timestamp: reservation.checkin,
    });
  }

  return entries.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(5rem,30%)_minmax(0,1fr)] items-center gap-3 py-2.5">
      <dt className="text-xs text-[var(--admin-muted)]">{label}</dt>
      <dd className="min-w-0 text-[var(--admin-text)]">{value || "—"}</dd>
    </div>
  );
}

function SensitiveValue({
  label,
  masked,
  value,
}: {
  label: string;
  masked: string;
  value: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <span className="flex items-center gap-1">
      <span className="min-w-0">{shown ? value : masked}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 shrink-0 text-[var(--admin-muted)]"
        aria-label={`${shown ? "Ocultar" : "Mostrar"} ${label}`}
        onClick={() => setShown((current) => !current)}
      >
        {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
    </span>
  );
}

// O envio inclui dados pessoais e bancários. Consultar somente ao expandir e sem polling.
function SubmittedDetails({ implementationId }: { implementationId: string }) {
  const [open, setOpen] = useState(false);
  const submission = useQuery({
    ...ownerOnboardingSubmissionQuery(implementationId),
    enabled: open,
    refetchInterval: false,
  });
  const draft = submission.data;
  return (
    <details
      className="group mt-2 border-t border-[var(--admin-border)] pt-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 font-medium text-[var(--admin-primary)]">
        Cadastro da implantação{" "}
        <ChevronDown size={16} className="group-open:rotate-180" aria-hidden />
      </summary>
      {open &&
        (submission.isError ? (
          <ErrorRows onRetry={() => void submission.refetch()} />
        ) : submission.isPending || submission.isFetching ? (
          <p role="status">Consultando cadastro…</p>
        ) : !draft ? (
          <p className="text-[var(--admin-muted)]">Nenhum cadastro recebido.</p>
        ) : (
          <>
            <p className="text-xs text-[var(--admin-muted)]">
              {draft.submittedAt
                ? "Cadastro recebido, sujeito a conferência."
                : "Cadastro em andamento."}
            </p>
            <dl className="divide-y divide-[var(--admin-border)]">
              {draft.street && (
                <Detail
                  label="Endereço"
                  value={`${draft.street}${draft.number ? `, ${draft.number}` : ""}${draft.city ? ` · ${draft.city}/${draft.state}` : ""}`}
                />
              )}
              {draft.bankName && <Detail label="Banco para repasse" value={draft.bankName} />}
              {draft.accountHolder && (
                <Detail label="Titular da conta" value={draft.accountHolder} />
              )}
              {draft.pixKey && (
                <Detail
                  label="Chave Pix"
                  value={
                    <SensitiveValue
                      label="chave Pix"
                      masked={maskPixKey(draft.pixKey)}
                      value={draft.pixKey}
                    />
                  }
                />
              )}
              {draft.people.length > 1 && (
                <Detail label="Proponentes" value={`${draft.people.length} pessoas informadas`} />
              )}
            </dl>
          </>
        ))}
    </details>
  );
}

function ownerForm(owner: OwnerRecord) {
  return {
    name: owner.name,
    phone: owner.phone ?? "",
    email: owner.email ?? "",
    document: owner.document ?? "",
  };
}

/** Dados de contato do proprietário — editáveis (cadastro rápido, completado depois). */
function OwnerContactPanel({ owner }: { owner: OwnerRecord }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => ownerForm(owner));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const complete = !!(owner.document && owner.email && owner.phone);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["owners", "detail", owner.id] }),
      queryClient.invalidateQueries({ queryKey: ["owners", "list"] }),
    ]);

  const save = useMutation({
    mutationFn: () => {
      const result = ownerAdminEditSchema.safeParse(form);
      if (!result.success) {
        const nextErrors = Object.fromEntries(
          result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
        );
        setErrors(nextErrors);
        throw new Error("Confira os campos destacados.");
      }
      setErrors({});
      return adminApi.owners.update(owner.id, result.data);
    },
    onSuccess: async () => {
      await invalidate();
      setEditing(false);
      toast.success("Cadastro salvo", {
        description: "Os dados do proprietário foram atualizados.",
      });
    },
    onError: (error) => toast.error("Não foi possível salvar", { description: error.message }),
  });

  const changeLifecycle = useMutation({
    mutationFn: (lifecycleStatus: OwnerLifecycleStatus) =>
      adminApi.owners.update(owner.id, { lifecycleStatus }),
    onSuccess: () => invalidate(),
    onError: () => toast.error("Não foi possível atualizar a situação do cadastro."),
  });

  return (
    <AdminSection
      title="Dados de contato"
      action={
        !editing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={changeLifecycle.isPending}
            onClick={() => {
              setForm(ownerForm(owner));
              setErrors({});
              setEditing(true);
            }}
          >
            <Pencil aria-hidden /> Editar
          </Button>
        )
      }
    >
      {editing ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!save.isPending && form.name.trim()) save.mutate();
          }}
        >
          <ContactField
            label="Nome"
            value={form.name}
            onChange={(v) => setForm((f) => ({ ...f, name: v }))}
            error={errors["name"]}
          />
          <ContactField
            label="Telefone"
            value={formatBrazilianPhone(form.phone)}
            onChange={(v) => setForm((f) => ({ ...f, phone: formatBrazilianPhone(v) }))}
            error={errors["phone"]}
          />
          <ContactField
            label="E-mail"
            value={form.email}
            onChange={(v) => setForm((f) => ({ ...f, email: v }))}
            error={errors["email"]}
          />
          <ContactField
            label="CPF/CNPJ"
            value={formatBrazilianDocument(form.document)}
            onChange={(v) => setForm((f) => ({ ...f, document: formatBrazilianDocument(v) }))}
            error={errors["document"]}
          />
          <div className="flex items-center gap-2 sm:col-span-2">
            <AdminActionButton type="submit" disabled={save.isPending || !form.name.trim()}>
              {save.isPending ? "Salvando…" : "Salvar"}
            </AdminActionButton>
            <Button
              type="button"
              variant="ghost"
              disabled={save.isPending}
              onClick={() => setEditing(false)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="divide-y divide-[var(--admin-border)]">
            <Detail
              label="Telefone"
              value={owner.phone ? formatBrazilianPhone(owner.phone) : null}
            />
            <Detail label="E-mail" value={owner.email} />
            <Detail
              label="CPF/CNPJ"
              value={
                owner.document && (
                  <SensitiveValue
                    label="CPF/CNPJ"
                    masked={maskDocument(owner.document)}
                    value={formatBrazilianDocument(owner.document)}
                  />
                )
              }
            />
            <Detail
              label="Situação"
              value={
                <select
                  aria-label="Situação do proprietário"
                  value={owner.lifecycleStatus}
                  onChange={(event) =>
                    changeLifecycle.mutate(event.target.value as OwnerLifecycleStatus)
                  }
                  disabled={changeLifecycle.isPending}
                  className="admin-input min-h-9 max-w-full px-2 text-sm disabled:opacity-60"
                >
                  {(Object.keys(lifecycleLabels) as OwnerLifecycleStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {lifecycleLabels[s]}
                    </option>
                  ))}
                </select>
              }
            />
          </dl>
          {!complete && (
            <p className="mt-1 text-xs text-[var(--admin-warning)]">
              Complete os dados antes de formalizar contratos e repasses.
            </p>
          )}
        </>
      )}
    </AdminSection>
  );
}

function ContactField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className="admin-input min-h-10 w-full min-w-0 px-3 py-2 text-sm"
      />
      {error && (
        <span className="text-xs text-[var(--admin-danger)]" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

const ownerTaskKindLabels: Record<string, string> = {
  banking_data: "Dado bancário",
  wifi_info: "Wi-Fi",
  regulation_document: "Documento de regularização",
  custom: "Outro",
};

const ownerTaskStatusLabels: Record<OwnerTaskStatus, string> = {
  pending: "Pendente",
  done: "Resolvida",
  dismissed: "Dispensada",
};

/**
 * "Precisamos de você" (Fase 17I) — pendências que o proprietário
 * precisa resolver, visíveis também para ele no portal. Marcar como
 * resolvida é sempre uma ação do time interno confirmando que o dado
 * chegou de verdade — a RLS nem permite o proprietário escrever aqui.
 */
function OwnerTasksPanel({ ownerId }: { ownerId: string }) {
  const queryClient = useQueryClient();
  const query = useQuery(ownerTasksQuery(ownerId));
  const [kind, setKind] = useState("banking_data");
  const [title, setTitle] = useState("");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["owner-tasks", ownerId] });

  const create = useMutation({
    mutationFn: () =>
      adminApi.ownerTasks.create({
        ownerId,
        implementationId: null,
        kind,
        title: title.trim(),
        description: null,
      }),
    onSuccess: async () => {
      setTitle("");
      await invalidate();
    },
  });

  const updateStatus = useMutation({
    mutationFn: (params: { id: string; status: OwnerTaskStatus }) =>
      adminApi.ownerTasks.updateStatus(params.id, params.status),
    onSuccess: invalidate,
  });

  const tasks = query.data ?? [];
  const pending = tasks.filter((t) => t.status === "pending");

  return (
    <div className={panel}>
      <h2
        className="mb-3 text-sm"
        style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink)" }}
      >
        Precisamos de você{" "}
        {pending.length > 0 ? `(${pending.length} pendente${pending.length === 1 ? "" : "s"})` : ""}
      </h2>

      {query.isPending ? (
        <p className="text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Carregando...
        </p>
      ) : query.isError ? (
        <ErrorRows onRetry={() => void query.refetch()} />
      ) : tasks.length === 0 ? (
        <p className="mb-3 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Nenhuma pendência registrada.
        </p>
      ) : (
        <ul className="mb-3 divide-y text-sm" style={{ borderColor: "var(--stayo-border)" }}>
          {tasks.map((task) => (
            <li key={task.id} className="flex items-center justify-between gap-2 py-2">
              <div>
                <p>{task.title}</p>
                <p className="text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
                  {ownerTaskKindLabels[task.kind] ?? task.kind} ·{" "}
                  {ownerTaskStatusLabels[task.status]}
                </p>
              </div>
              {task.status === "pending" && (
                <button
                  type="button"
                  onClick={() => updateStatus.mutate({ id: task.id, status: "done" })}
                  disabled={updateStatus.isPending}
                  className="rounded-[var(--radius-control)] border px-2 py-1 text-xs disabled:opacity-60"
                  style={{ borderColor: "var(--stayo-border)", color: "var(--stayo-forest)" }}
                >
                  Marcar resolvida
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() === "") return;
          create.mutate();
        }}
      >
        <select
          aria-label="Tipo de pendência"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className="max-w-full rounded-[var(--radius-control)] border px-2 py-2 text-sm"
          style={{ borderColor: "var(--stayo-border)", color: "var(--stayo-ink)" }}
        >
          {Object.entries(ownerTaskKindLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="O que falta?"
          className="min-w-[160px] flex-1 rounded-[var(--radius-control)] border px-3 py-2 text-sm outline-none"
          style={{ borderColor: "var(--stayo-border)", color: "var(--stayo-ink)" }}
        />
        <button
          type="submit"
          disabled={create.isPending || title.trim() === ""}
          className="rounded-[var(--radius-control)] px-3 py-2 text-sm disabled:opacity-60"
          style={{ backgroundColor: "var(--stayo-forest)", color: "#fdfdfb" }}
        >
          {create.isPending ? "Adicionando..." : "Adicionar pendência"}
        </button>
      </form>
    </div>
  );
}

/**
 * Anexos/documentos do proprietário (Fase 17I) — só existe com Supabase
 * configurado (Storage privado real, ver `src/lib/api/attachments.ts`).
 * Sem isso, não há onde guardar o binário de verdade.
 */
function OwnerAttachmentsPanel({ ownerId }: { ownerId: string }) {
  const queryClient = useQueryClient();
  const available = isAttachmentsAvailable();
  const query = useQuery({
    queryKey: ["owner-attachments", ownerId],
    queryFn: () => listOwnerAttachments(ownerId),
    enabled: available,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["owner-attachments", ownerId] });

  const upload = useMutation({
    mutationFn: (file: File) =>
      uploadOwnerAttachment({
        ownerId,
        implementationId: null,
        ownerTaskId: null,
        category: "custom",
        file,
      }),
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: (params: { id: string; storagePath: string }) =>
      deleteOwnerAttachment(params.id, params.storagePath),
    onSuccess: invalidate,
  });

  const download = useMutation({
    mutationFn: (storagePath: string) => getAttachmentSignedUrl(storagePath),
    onSuccess: (url) => window.open(url, "_blank", "noopener,noreferrer"),
  });

  if (!available) {
    return (
      <div className={panel}>
        <h2
          className="mb-1 text-sm"
          style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink)" }}
        >
          Anexos
        </h2>
        <p className="text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Não disponível sem um projeto Supabase configurado.
        </p>
      </div>
    );
  }

  return (
    <div className={panel}>
      <h2
        className="mb-3 text-sm"
        style={{ fontFamily: "var(--stayo-font-display)", color: "var(--stayo-ink)" }}
      >
        Anexos
      </h2>

      {query.isPending ? (
        <p className="text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Carregando...
        </p>
      ) : query.isError ? (
        <ErrorRows onRetry={() => void query.refetch()} />
      ) : (query.data ?? []).length === 0 ? (
        <p className="mb-3 text-sm" style={{ color: "var(--stayo-ink-muted)" }}>
          Nenhum anexo enviado ainda.
        </p>
      ) : (
        <ul className="mb-3 divide-y text-sm" style={{ borderColor: "var(--stayo-border)" }}>
          {(query.data ?? []).map((att) => (
            <li key={att.id} className="flex items-center justify-between gap-2 py-2">
              <span className="truncate">{att.filename}</span>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => download.mutate(att.storagePath)}
                  className="text-xs underline"
                  style={{ color: "var(--stayo-forest)" }}
                >
                  Baixar
                </button>
                <button
                  type="button"
                  onClick={() => remove.mutate({ id: att.id, storagePath: att.storagePath })}
                  className="text-xs underline"
                  style={{ color: "var(--stayo-danger)" }}
                >
                  Remover
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <input
        type="file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
          e.target.value = "";
        }}
        disabled={upload.isPending}
        className="max-w-full text-sm"
      />
      {upload.isPending && (
        <p className="mt-1 text-xs" style={{ color: "var(--stayo-ink-muted)" }}>
          Enviando...
        </p>
      )}
    </div>
  );
}
