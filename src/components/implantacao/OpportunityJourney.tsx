import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronRight,
  CircleUserRound,
  ClipboardCheck,
  CloudOff,
  FileText,
  House,
  Info,
  Loader2,
  MoreHorizontal,
  Trash2,
  type LucideIcon,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "../ui/button";
import { PostalCodeInput } from "../ui/postal-code-input";
import { Checkbox } from "../ui/checkbox";
import { CondominiumForm } from "../condominios/CondominiumForm";
import {
  emptyCondominiumForm,
  inputFromForm,
  type CondominiumFormValues,
} from "@/lib/condominium-form";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { DeleteImplementationButton } from "./DeleteImplementationButton";
import { GuidePanel } from "./guide/GuidePanel";
import { GuidedInventoryPanel } from "./guide/GuidedInventoryPanel";
import {
  CommercialConflict,
  conditionsQuery,
  saveCommercialDraft,
  type Conditions,
  type ConditionsPatch as Cond,
} from "../../lib/api/commercial-conditions";
import type { CommercialCloseGuard } from "./useCommercialDraft";
import { useOpportunityAutosave, type SaveState } from "../../hooks/use-opportunity-autosave";
import {
  autosaveOpportunity,
  loadOpportunityForm,
  type FormField,
  type FormValues,
} from "../../lib/api/opportunity-form";
import { completeOpportunityDraft, saveOpportunityContact } from "../../lib/api/opportunities";
import {
  adminApi,
  adminCondominiumsListQuery,
  commercialTermDefaultsQuery,
  coreApi,
} from "../../lib/api/queries";
import { commercialProposalsApi } from "../../lib/api/commercial-proposals";
import { getOpportunityDraftState } from "../../lib/api/opportunities";
import { journeyLabel, proposalStage } from "../../lib/journey-states";
import { opportunityPreparationSummaryQuery } from "../../lib/api/opportunity-review";
import { draftSource, draftSourceKey, saveProposalDraft } from "./proposal-draft";
import { parseBRLInput } from "../../lib/money-input";
import {
  buildGuidedDraftInput,
  flushGuidedDraft,
  type GuidedDraftQueue,
  guidedOptionsFromVersion,
  optionFromTemplate,
} from "../../lib/guided-proposal";
import { formatBrazilianPhone } from "../../lib/owner-form-validation";
import {
  JOURNEY_STEPS,
  proposalNumberChoice,
  validateContact,
  type JourneyStep,
} from "../../lib/opportunity-journey";
import type { ImplementationProject } from "../../types/core";
import type { AdminCondominium } from "../../types/admin";
import { PROPOSAL_ITEM_TEMPLATES } from "../../config/proposal-item-templates";
import { resolveQuickCommercialConfirmationDefaults } from "../../config/commercial-defaults";
import type { ProposalItemOption } from "../../types/commercial-proposal";

const validMoney = (value: string) =>
  /^((\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?|\d+\.\d{1,2})$/.test(value);
const inputClass =
  "w-full min-h-12 rounded-[var(--radius-control)] border px-3 py-3 text-base outline-none transition focus:ring-2 focus:ring-[var(--stayo-forest)]/25";
const inputStyle = {
  backgroundColor: "var(--stayo-surface)",
  borderColor: "var(--stayo-border)",
  color: "var(--stayo-ink)",
};
const muted = { color: "var(--stayo-ink-muted)" };

const fieldLabels: Record<FormField, string> = {
  nickname: "Título da implantação",
  condominium_name: "Condomínio",
  tower: "Torre",
  unit: "Unidade",
  address: "Endereço",
  city: "Cidade",
  postal_code: "CEP",
  property_type: "Tipo de imóvel",
  bedrooms: "Quartos",
  capacity: "Capacidade",
  notes: "Observações internas",
  owner_facing_notes: "Observações para o proprietário",
};

export function OpportunityJourney(props: {
  implementation: ImplementationProject;
  step: JourneyStep;
  onStepChange: (step: JourneyStep) => void;
  onExit: () => void;
  closeGuard?: CommercialCloseGuard;
}) {
  const formQ = useQuery({
    queryKey: ["opportunity", "form", props.implementation.id],
    queryFn: () => loadOpportunityForm(props.implementation.id),
    staleTime: Infinity,
    gcTime: 0,
  });
  if (formQ.isPending)
    return (
      <p className="flex items-center gap-2 py-10 text-sm" style={muted}>
        <Loader2 className="size-4 animate-spin" /> Abrindo o cadastro…
      </p>
    );
  if (formQ.isError || !formQ.data)
    return (
      <div role="alert" className="py-10 text-sm">
        Não conseguimos abrir o cadastro.{" "}
        <button type="button" className="underline" onClick={() => void formQ.refetch()}>
          Tentar novamente
        </button>
      </div>
    );
  return <JourneyBody key={props.implementation.id} {...props} initial={formQ.data.values} />;
}

function JourneyBody({
  implementation,
  step,
  onStepChange,
  onExit,
  closeGuard,
  initial,
}: {
  implementation: ImplementationProject;
  step: JourneyStep;
  onStepChange: (step: JourneyStep) => void;
  onExit: () => void;
  closeGuard?: CommercialCloseGuard;
  initial: FormValues;
}) {
  const id = implementation.id;
  const queryClient = useQueryClient();
  const auto = useOpportunityAutosave(id, initial);
  const { values: v, isSaving: savingFields, hasUnsaved: unsavedFields } = auto;
  const hasConflicts = auto.conflicts.length > 0;
  const index = JOURNEY_STEPS.findIndex((s) => s.id === step);
  const conflictRef = useRef<HTMLElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const previousConflicts = useRef(0);

  // Mudar de etapa não é uma edição e não deve gerar uma gravação.
  const lastSavedStep = useRef<JourneyStep | null>(null);
  const markEdited = () => {
    if (lastSavedStep.current === step) return;
    lastSavedStep.current = step;
    void autosaveOpportunity(id, { draft_step: step }, {}).catch(() => {
      if (lastSavedStep.current === step) lastSavedStep.current = null;
    });
  };
  const setField = (key: FormField, value: string) => {
    markEdited();
    auto.set(key, value);
  };

  // Contato (nome/telefone) salvo à parte, com o mesmo padrão de debounce.
  const [contact, setContact] = useState({
    name: implementation.ownerName ?? "",
    phone: implementation.ownerPhone
      ? formatBrazilianPhone(implementation.ownerPhone.replace(/^55/, ""))
      : "",
  });
  const [contactState, setContactState] = useState<SaveState>("idle");
  const contactRef = useRef(contact);
  const contactRunning = useRef<Promise<boolean> | null>(null);
  const contactTimer = useRef<number | null>(null);
  const contactDirty = useRef(false);
  const saveContact = async (): Promise<boolean> => {
    if (contactRunning.current) return contactRunning.current;
    if (!contactDirty.current) return true;
    const run = async () => {
      while (contactDirty.current) {
        const current = contactRef.current;
        const errs = validateContact({ title: "xxx", ...current });
        if (errs.name || errs.phone) return false;
        await saveOpportunityContact(id, {
          contactName: current.name,
          phone: current.phone,
          title: "",
          existingOwnerId: null,
        });
        if (current === contactRef.current) contactDirty.current = false;
      }
      void queryClient.invalidateQueries({ queryKey: ["implementations"] });
      return true;
    };
    contactRunning.current = run().catch(() => false);
    const ok = await contactRunning.current;
    contactRunning.current = null;
    setContactState(ok ? "saved" : "error");
    return ok;
  };
  const changeContact = (k: "name" | "phone", value: string) => {
    const next = {
      ...contactRef.current,
      [k]: k === "phone" ? formatBrazilianPhone(value) : value,
    };
    markEdited();
    contactRef.current = next;
    setContact(next);
    contactDirty.current = true;
    setContactState("saving");
    if (contactTimer.current) window.clearTimeout(contactTimer.current);
    contactTimer.current = window.setTimeout(() => void saveContact(), 900);
  };

  // Condições da proposta: gravação por coluna em implementation_contract_conditions.
  const condQ = useQuery(conditionsQuery(id));
  const condBase = useRef<Conditions | null | undefined>(undefined);
  const [condConflict, setCondConflict] = useState(false);
  const commercialDefaultsQ = useQuery({
    ...commercialTermDefaultsQuery(),
    enabled: condQ.isSuccess && condQ.data === null,
  });
  const [condEdits, setCondEdits] = useState<Cond>({});
  const defaults = resolveQuickCommercialConfirmationDefaults(commercialDefaultsQ.data ?? []);
  const initialConditions: Cond = {
    administration_fee: defaults.administrationFee,
    turnover_cleaning_fee: defaults.turnoverCleaningFee,
    exclusivity: defaults.exclusivity,
    duration_months: defaults.durationMonths,
    notice_period_days: defaults.noticePeriodDays,
  };
  const cond = { ...(condQ.data ?? initialConditions), ...condEdits };
  const [condState, setCondState] = useState<SaveState>("idle");
  const condPending = useRef<Cond>({});
  const condRunning = useRef<Promise<boolean> | null>(null);
  const runCondSave = useCallback(async (): Promise<boolean> => {
    if (condRunning.current) return condRunning.current;
    if (!Object.keys(condPending.current).length) return true;
    if (condConflict) return false;
    const run = async () => {
      while (Object.keys(condPending.current).length) {
        const patch = condPending.current;
        condPending.current = {};
        try {
          if (condBase.current === undefined) throw new CommercialConflict();
          const saved = await saveCommercialDraft(id, condBase.current, patch);
          condBase.current = saved;
          await queryClient.cancelQueries({
            queryKey: conditionsQuery(id).queryKey,
          });
          queryClient.setQueryData(conditionsQuery(id).queryKey, saved);
          void queryClient.invalidateQueries({
            queryKey: ["implementation-contract-conditions", id, "summary"],
          });
        } catch (error) {
          if (error instanceof CommercialConflict) setCondConflict(true);
          condPending.current = { ...patch, ...condPending.current };
          return false;
        }
      }
      return true;
    };
    setCondState("saving");
    condRunning.current = run();
    const ok = await condRunning.current;
    condRunning.current = null;
    if (ok) {
      setCondEdits({});
      condBase.current = undefined;
    }
    setCondState(ok ? "saved" : "error");
    return ok;
  }, [id, queryClient, condConflict]);
  const setC = (patch: Cond) => {
    if (condConflict || !condQ.isSuccess || (condQ.data === null && !commercialDefaultsQ.isSuccess))
      return;
    if (Object.entries(patch).every(([key, value]) => (cond[key as keyof Cond] ?? null) === value))
      return;
    markEdited();
    const firstEdit = condBase.current === undefined;
    if (firstEdit) condBase.current = condQ.data;
    const edited = condQ.data === null && firstEdit ? { ...initialConditions, ...patch } : patch;
    setCondEdits((previous) => ({ ...previous, ...edited }));
    condPending.current = { ...condPending.current, ...edited };
    setCondState("saving");
    void runCondSave();
  };

  const reloadConditions = async () => {
    if (
      condRunning.current ||
      !window.confirm("Descartar suas alterações não salvas nas condições?")
    )
      return;
    const result = await condQ.refetch();
    if (!result.isSuccess) return;
    condPending.current = {};
    condBase.current = undefined;
    setCondEdits({});
    setCondConflict(false);
    setCondState("idle");
  };

  const proposalsQ = useQuery({
    queryKey: ["commercial-proposals", id],
    queryFn: () => commercialProposalsApi.list(id),
  });
  const preparationReviewQ = useQuery({
    ...opportunityPreparationSummaryQuery(id),
    enabled: step === "revisao",
  });
  const needsDefaults = condQ.data === null;
  const commercialError =
    condQ.isError || proposalsQ.isError || (needsDefaults && commercialDefaultsQ.isError);
  const commercialPending =
    condQ.isPending || proposalsQ.isPending || (needsDefaults && commercialDefaultsQ.isPending);
  const retryCommercial = () => {
    if (condQ.isError) void condQ.refetch();
    if (proposalsQ.isError) void proposalsQ.refetch();
    if (needsDefaults && commercialDefaultsQ.isError) void commercialDefaultsQ.refetch();
  };

  const proposalSource = draftSource(proposalsQ.data ?? []);
  const queue = useRef<GuidedDraftQueue>({
    source: null,
    pending: null,
    running: null,
  });
  const [proposalOptions, setProposalOptions] = useState<ProposalItemOption[]>([]);
  const [proposalState, setProposalState] = useState<SaveState>("idle");
  const [proposalError, setProposalError] = useState<string | null>(null);
  const proposalTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!proposalsQ.isSuccess || queue.current.pending || queue.current.running) return;
    queue.current.source = proposalSource;
    setProposalOptions(guidedOptionsFromVersion(proposalSource));
  }, [proposalSource, proposalsQ.isSuccess]);

  const saveProposal = async (): Promise<boolean> => {
    const edits = queue.current;
    if (!edits.pending && !edits.running) return true;
    if (queryClient.getQueryState(["commercial-proposals", id])?.status !== "success") {
      setProposalState("error");
      setProposalError("Confira a proposta antes de salvar os serviços.");
      return false;
    }
    try {
      await flushGuidedDraft(edits, async (source, options) => {
        const input = buildGuidedDraftInput({
          implementationId: id,
          version: source,
          options,
          commandId: crypto.randomUUID(),
        });
        const saved = await saveProposalDraft(
          commercialProposalsApi,
          draftSourceKey(source),
          source,
          input,
        );
        await queryClient.cancelQueries({ queryKey: ["commercial-proposals", id] });
        queryClient.setQueryData<typeof proposalsQ.data>(
          ["commercial-proposals", id],
          (versions) => [saved, ...(versions ?? []).filter((v) => v.id !== saved.id)],
        );
        return saved;
      });
      setProposalError(null);
      setProposalState("saved");
      void queryClient.invalidateQueries({
        queryKey: ["implementations", "journey-states"],
      });
      return true;
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : "Confira os serviços e tente de novo.");
      setProposalState("error");
      return false;
    }
  };

  const changeProposalOptions = (next: ProposalItemOption[]) => {
    markEdited();
    queue.current.pending = next;
    setProposalOptions(next);
    setProposalError(null);
    setProposalState("saving");
    if (proposalTimer.current) window.clearTimeout(proposalTimer.current);
    proposalTimer.current = window.setTimeout(() => void saveProposal(), 900);
  };
  const discardProposalEdits = async () => {
    if (
      queue.current.running ||
      !window.confirm("Descartar as alterações não salvas dos serviços?")
    )
      return;
    if (proposalTimer.current) window.clearTimeout(proposalTimer.current);
    const pending = queue.current.pending;
    const result = await proposalsQ.refetch();
    if (!result.isSuccess || queue.current.pending !== pending || queue.current.running) return;
    const source = draftSource(result.data);
    queue.current.source = source;
    queue.current.pending = null;
    setProposalOptions(guidedOptionsFromVersion(source));
    setProposalError(null);
    setProposalState("idle");
  };
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [id, step]);

  useEffect(() => {
    const previousCount = previousConflicts.current;
    previousConflicts.current = auto.conflicts.length;
    // A resposta do autosave pode chegar enquanto a pessoa ainda está digitando.
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement
    )
      return;
    if (auto.conflicts.length) conflictRef.current?.focus();
    else if (previousCount) continueRef.current?.focus();
  }, [auto.conflicts.length]);

  useEffect(() => {
    const edits = queue.current;
    const saving = () =>
      Boolean(savingFields() || edits.running || condRunning.current || contactRunning.current);
    const unsaved = () =>
      Boolean(
        unsavedFields() ||
        edits.pending ||
        contactDirty.current ||
        Object.keys(condPending.current).length,
      );
    const mayClose = () => {
      if (saving()) {
        toast.info("Aguarde o salvamento do cadastro.");
        return false;
      }
      return !unsaved() || window.confirm("Descartar as alterações não salvas do cadastro?");
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (saving() || unsaved()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    if (closeGuard) closeGuard.current = mayClose;
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      if (closeGuard?.current === mayClose) closeGuard.current = null;
      if (contactTimer.current) window.clearTimeout(contactTimer.current);
      if (proposalTimer.current) window.clearTimeout(proposalTimer.current);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [closeGuard, savingFields, unsavedFields]);

  const saveState: SaveState = [auto.state, contactState, condState, proposalState].includes(
    "error",
  )
    ? "error"
    : [auto.state, contactState, condState, proposalState].includes("saving")
      ? "saving"
      : [auto.state, contactState, condState, proposalState].includes("saved")
        ? "saved"
        : "idle";
  const retry = () => {
    void auto.retry();
    void saveContact();
    if (condState === "error") void runCondSave();
    if (proposalState === "error") void saveProposal();
  };

  const flushAll = async () => {
    if (contactTimer.current) window.clearTimeout(contactTimer.current);
    if (proposalTimer.current) window.clearTimeout(proposalTimer.current);
    const [a, b, c, d] = await Promise.all([
      auto.flush(),
      saveContact(),
      runCondSave(),
      saveProposal(),
    ]);
    const saved =
      a &&
      b &&
      c &&
      d &&
      !savingFields() &&
      !unsavedFields() &&
      !queue.current.pending &&
      !contactDirty.current &&
      !Object.keys(condPending.current).length &&
      !condRunning.current;
    if (!saved)
      toast.error("Não foi possível salvar agora", {
        description: "O que você digitou continua aqui.",
      });
    return saved;
  };
  const [editingFromReview, setEditingFromReview] = useState(false);
  const go = async (next: JourneyStep) => {
    const ok = await flushAll();
    if (ok) {
      onStepChange(next);
    }
    return ok;
  };
  const editFromReview = async (next: JourneyStep) => {
    const ok = await go(next);
    if (ok) setEditingFromReview(true);
  };
  const returnToReview = async () => {
    const ok = await flushAll();
    if (!ok) return;
    setEditingFromReview(false);
    onStepChange("revisao");
  };
  const exit = async () => {
    const ok = await flushAll();
    if (ok) onExit();
  };

  const finalSubmission = useRef(false);
  const isLast = index === JOURNEY_STEPS.length - 1;
  const next = async () => {
    if (editingFromReview) return void returnToReview();
    if (!isLast) void go(JOURNEY_STEPS[index + 1]!.id);
  };
  const back = async () => {
    if (editingFromReview) return void returnToReview();
    if (index > 0) void go(JOURNEY_STEPS[index - 1]!.id);
    else void exit();
  };

  const complete = useMutation({
    mutationFn: async () => {
      const ok = await flushAll();
      if (!ok) throw new Error("Salve os dados antes de concluir o cadastro.");
      await completeOpportunityDraft(id);
    },
    onSuccess: () => {
      toast.success("Cadastro inicial concluído", {
        description: "Nada foi enviado ao proprietário.",
      });
      onExit();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Não foi possível concluir."),
  });

  const submitComplete = () => {
    if (finalSubmission.current || commercialError || commercialPending) return;
    finalSubmission.current = true;
    complete.mutate(undefined, {
      onSettled: () => {
        finalSubmission.current = false;
      },
    });
  };

  let content: ReactNode = null;
  if (step === "contato") {
    content = (
      <div className="flex flex-col gap-4">
        <TextField
          label="Título da implantação"
          value={v.nickname}
          onChange={(x) => setField("nickname", x)}
        />
        <TextField
          label="Nome do proprietário"
          value={contact.name}
          onChange={(x) => changeContact("name", x)}
        />
        <TextField
          label="Telefone / WhatsApp"
          value={contact.phone}
          inputMode="tel"
          onChange={(x) => changeContact("phone", x)}
          error={
            contactState === "error"
              ? validateContact({ title: "xxx", ...contact }).phone
              : undefined
          }
        />
      </div>
    );
  } else if (step === "imovel") {
    content = (
      <PropertyQuestions
        implementationId={id}
        initialCondominiumId={implementation.condominiumId ?? null}
        v={v}
        set={setField}
        flush={auto.flush}
      />
    );
  } else if (step === "proposta") {
    content = condConflict ? (
      <p role="alert" className="text-sm text-destructive">
        As condições foram alteradas por outra sessão. Confira a versão atual antes de editar.{" "}
        <Button variant="link" onClick={() => void reloadConditions()}>
          Recarregar condições
        </Button>
      </p>
    ) : commercialError ? (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível consultar os dados comerciais.{" "}
        <Button variant="link" onClick={retryCommercial}>
          Tentar novamente
        </Button>
      </p>
    ) : commercialPending ? (
      <div className="flex items-center gap-2 py-10 text-sm" style={muted}>
        <Loader2 className="size-4 animate-spin" /> Carregando condições da proposta…
      </div>
    ) : (
      <ProposalBlocks
        cond={cond}
        setC={setC}
        proposalOptions={proposalOptions}
        onProposalOptionsChange={changeProposalOptions}
        proposalsPending={proposalsQ.isPending}
      />
    );
  } else if (step === "implantacao") {
    content = <PreparationWorkspace implementationId={id} />;
  } else {
    const propertyIdentification =
      [v.condominium_name, v.tower, v.unit]
        .map((value) => value.trim())
        .filter(Boolean)
        .join(" · ") ||
      [v.address, v.city]
        .map((value) => value.trim())
        .filter(Boolean)
        .join(" · ") ||
      "Identificação a completar";
    const propertyFacts = [
      reviewPropertyType(v.property_type),
      reviewBedrooms(v.bedrooms),
      v.capacity ? `até ${v.capacity} hóspedes` : "Capacidade a definir",
    ]
      .filter(Boolean)
      .join(" · ");
    const commercialPrimary = [
      cond.administration_fee == null
        ? "Administração a definir"
        : `${cond.administration_fee}% administração`,
      cond.turnover_cleaning_fee == null
        ? "Limpeza a definir"
        : `${formatReviewMoney(cond.turnover_cleaning_fee)} limpeza`,
    ].join(" · ");
    const commercialSecondary = [
      reviewPreparationLabel(cond),
      cond.exclusivity === true
        ? "Exclusividade"
        : cond.exclusivity === false
          ? "Sem exclusividade"
          : "Exclusividade a definir",
      cond.duration_months == null ? "Vigência a definir" : `${cond.duration_months} meses`,
      cond.notice_period_days == null ? "Aviso a definir" : `${cond.notice_period_days} dias`,
    ].join(" · ");
    const preparationPrimary = preparationReviewQ.isPending
      ? "Carregando resumo…"
      : preparationReviewQ.isError
        ? "Resumo indisponível"
        : `${preparationReviewQ.data?.checked ?? 0} ${(preparationReviewQ.data?.checked ?? 0) === 1 ? "item conferido" : "itens conferidos"} · ${preparationReviewQ.data?.missing ?? 0} ${preparationReviewQ.data?.missing === 1 ? "faltante" : "faltantes"}`;

    content = (
      <div className="flex flex-col gap-4">
        <section
          className="overflow-hidden rounded-[var(--radius-card)] border"
          style={{
            backgroundColor: "var(--stayo-surface)",
            borderColor: "var(--stayo-border)",
          }}
        >
          <div className="px-4 py-5 sm:px-6">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Revise o cadastro inicial
            </h2>
            <p className="mt-1 text-sm" style={muted}>
              Você pode completar os demais detalhes depois.
            </p>
          </div>
          <div className="border-t px-4 sm:px-6" style={{ borderColor: "var(--stayo-border)" }}>
            <ReviewSummaryRow
              icon={CircleUserRound}
              title="Contato"
              primary={contact.name || "Proprietário a completar"}
              secondary={contact.phone || "Telefone a completar"}
              onEdit={() => void editFromReview("contato")}
            />
            <ReviewSummaryRow
              icon={House}
              title="Imóvel"
              primary={propertyIdentification}
              secondary={propertyFacts}
              onEdit={() => void editFromReview("imovel")}
            />
            <ReviewSummaryRow
              icon={FileText}
              title="Comercial"
              primary={
                commercialError
                  ? "Dados comerciais indisponíveis"
                  : commercialPending
                    ? "Consultando condições…"
                    : commercialPrimary
              }
              secondary={
                commercialError
                  ? "Abra a etapa Comercial para tentar novamente."
                  : commercialPending
                    ? "Aguarde a consulta."
                    : commercialSecondary
              }
              onEdit={() => void editFromReview("proposta")}
            />
            <ReviewSummaryRow
              icon={ClipboardCheck}
              title="Preparação"
              primary={preparationPrimary}
              secondary={
                preparationReviewQ.isError
                  ? "Edite a preparação para conferir os itens."
                  : "Os demais itens podem ser conferidos depois."
              }
              onEdit={() => void editFromReview("implantacao")}
            />
            <div
              className="my-4 flex items-start gap-2 rounded-[var(--radius-control)] px-3 py-3 text-xs sm:text-sm"
              style={{
                backgroundColor: "var(--stayo-surface-muted)",
                color: "var(--stayo-ink-muted)",
              }}
            >
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>A ficha já existe. A proposta é publicada depois, pela área Comercial.</p>
            </div>
          </div>
        </section>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="outline"
            className="min-h-12 sm:min-w-28"
            disabled={complete.isPending}
            onClick={() => void back()}
          >
            Voltar
          </Button>
          <div className="hidden sm:block sm:flex-1" />
          <Button
            type="button"
            className="min-h-12 bg-[var(--stayo-forest)] text-[var(--primary-foreground)] hover:bg-[var(--stayo-forest)]/90 sm:min-w-56"
            disabled={hasConflicts || complete.isPending || commercialError || commercialPending}
            onClick={submitComplete}
          >
            {complete.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Check className="size-4" />
            )}
            Concluir cadastro inicial
          </Button>
        </div>
      </div>
    );
  }

  const propertyStep = step === "imovel";
  const commercialStep = step === "proposta";
  const preparationStep = step === "implantacao";
  const reviewStep = step === "revisao";

  return (
    <div
      className={`mx-auto flex w-full flex-col pb-28 sm:pb-6 ${
        propertyStep || commercialStep || preparationStep || reviewStep
          ? "max-w-5xl gap-6"
          : "max-w-2xl gap-5"
      }`}
    >
      <header className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold">{implementation.code}</span>
            <span
              className="hidden rounded-full px-2 py-0.5 text-[11px] font-semibold sm:inline"
              style={{
                backgroundColor: "var(--stayo-gold-soft)",
                color: "var(--stayo-ink)",
              }}
            >
              <JourneyStateText implementation={implementation} />
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!hasConflicts && <SaveStatus state={saveState} onRetry={retry} compact />}
            <JourneyActions implementation={implementation} />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 gap-1.5 px-3"
              onClick={() => void exit()}
            >
              <X className="size-4" aria-hidden="true" />
              Fechar
            </Button>
          </div>
        </div>
        <div>
          <p className="text-xs font-medium" style={muted}>
            Cadastro inicial · Etapa {index + 1} de {JOURNEY_STEPS.length}
          </p>
          <h1 className="mt-0.5 text-xl font-semibold tracking-tight sm:text-2xl">
            {STEP_TITLES[index]}
          </h1>
        </div>
        <div
          className="h-1 w-full overflow-hidden rounded-full"
          style={{ backgroundColor: "var(--stayo-border)" }}
          role="progressbar"
          aria-label="Progresso do cadastro inicial"
          aria-valuenow={index + 1}
          aria-valuemin={1}
          aria-valuemax={JOURNEY_STEPS.length}
        >
          <span
            className="block h-full rounded-full transition-[width]"
            style={{
              width: `${((index + 1) / JOURNEY_STEPS.length) * 100}%`,
              backgroundColor: "var(--stayo-forest)",
            }}
          />
        </div>
      </header>

      {hasConflicts && (
        <section
          ref={conflictRef}
          role="alert"
          tabIndex={-1}
          className="space-y-3 rounded-lg border p-3 text-sm"
        >
          <p className="font-medium">
            Outra sessão alterou o cadastro. Escolha o valor de cada campo para continuar.
          </p>
          {auto.conflicts.map(({ field, current, mine }) => (
            <fieldset key={field} className="min-w-0 space-y-2">
              <legend className="font-semibold">{fieldLabels[field]}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1">
                  <p className="break-words">{current || "Em branco"}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => auto.resolveConflict(field, "current")}
                  >
                    Usar valor salvo
                  </Button>
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="break-words">{mine || "Em branco"}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => auto.resolveConflict(field, "mine")}
                  >
                    Manter o que digitei
                  </Button>
                </div>
              </div>
            </fieldset>
          ))}
        </section>
      )}
      {commercialStep && proposalError && (
        <div role="alert" className="rounded-lg border p-3 text-sm text-destructive">
          {proposalError}{" "}
          <Button variant="link" size="sm" onClick={() => void discardProposalEdits()}>
            Recarregar serviços salvos
          </Button>
        </div>
      )}
      <div>{content}</div>

      {step !== "revisao" && (
        <footer
          className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:static sm:border-0 sm:p-0"
          style={{
            backgroundColor: "var(--stayo-surface)",
            borderColor: "var(--stayo-border)",
          }}
        >
          <Button type="button" variant="outline" className="min-h-12" onClick={back}>
            {editingFromReview ? "Voltar para revisão" : "Voltar etapa"}
          </Button>
          <Button
            ref={continueRef}
            type="button"
            disabled={hasConflicts || (commercialStep && (commercialError || commercialPending))}
            onClick={() => void next()}
            className="min-h-12 flex-1 bg-[var(--stayo-forest)] text-[var(--primary-foreground)] hover:bg-[var(--stayo-forest)]/90 sm:ml-auto sm:flex-none sm:px-8"
          >
            {editingFromReview ? "Salvar e voltar" : "Continuar"}
          </Button>
        </footer>
      )}
    </div>
  );
}

const STEP_TITLES = ["Contato", "Imóvel", "Comercial", "Preparação", "Revisão"] as const;

function PreparationWorkspace({ implementationId }: { implementationId: string }) {
  const [mode, setMode] = useState<"now" | "later" | null>(null);
  return (
    <section
      className="overflow-hidden rounded-[var(--radius-card)] border"
      style={{
        backgroundColor: "var(--stayo-surface)",
        borderColor: "var(--stayo-border)",
      }}
    >
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Quer conferir o inventário agora?</p>
          <p className="mt-0.5 text-xs" style={muted}>
            Enxoval, fornecedores e observações ficam na ficha.
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Conferência do inventário"
          className="grid grid-cols-2 gap-1 rounded-[var(--radius-control)] border p-1"
          style={{ borderColor: "var(--stayo-border)" }}
        >
          {(
            [
              ["now", "Conferir agora"],
              ["later", "Completar depois"],
            ] as const
          ).map(([value, label]) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setMode(value)}
                className="min-h-10 rounded-[calc(var(--radius-control)-2px)] px-3 text-sm font-medium whitespace-nowrap"
                style={{
                  backgroundColor: active ? "var(--stayo-forest)" : "transparent",
                  color: active ? "var(--primary-foreground)" : "var(--stayo-ink)",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      {mode === "now" && (
        <div className="border-t p-3 sm:p-5" style={{ borderColor: "var(--stayo-border)" }}>
          <GuidedInventoryPanel implementationId={implementationId} />
        </div>
      )}
      {mode === "later" && (
        <p
          className="border-t px-4 py-3 text-sm sm:px-5"
          style={{ borderColor: "var(--stayo-border)", ...muted }}
        >
          Tudo bem. O inventário fica disponível na aba Implantação da ficha.
        </p>
      )}
    </section>
  );
}

function JourneyActions({ implementation }: { implementation: ImplementationProject }) {
  const locked =
    implementation.status === "ativo" ||
    Boolean((implementation as { corePropertyId?: string | null }).corePropertyId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Mais ações"
        >
          <MoreHorizontal className="size-5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DeleteImplementationButton
          id={implementation.id}
          code={implementation.code}
          locked={locked}
          trigger={
            <DropdownMenuItem
              onSelect={(event) => event.preventDefault()}
              className="cursor-pointer text-[var(--stayo-danger)] focus:text-[var(--stayo-danger)]"
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Excluir oportunidade
            </DropdownMenuItem>
          }
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SaveStatus({
  state,
  onRetry,
  compact = false,
}: {
  state: SaveState;
  onRetry: () => void;
  compact?: boolean;
}) {
  if (state === "idle" || state === "saved") return null;
  if (state === "error")
    return (
      <p
        role="status"
        className={
          compact
            ? "flex items-center gap-1 text-xs whitespace-nowrap"
            : "flex items-center gap-1.5 text-xs"
        }
        style={{ color: "var(--stayo-danger)" }}
      >
        <CloudOff className="size-3.5" /> Não foi possível salvar ·{" "}
        <button type="button" className="underline" onClick={onRetry}>
          tentar novamente
        </button>
      </p>
    );
  return (
    <p
      role="status"
      className={
        compact
          ? "flex items-center gap-1 text-xs whitespace-nowrap"
          : "flex items-center gap-1.5 text-xs"
      }
      style={muted}
    >
      {state === "saving" ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <Check className="size-3.5" />
      )}
      Salvando…
    </p>
  );
}

function TextField({
  label,
  value,
  onChange,
  inputMode,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  inputMode?: "tel" | "numeric" | "decimal";
  error?: string | undefined;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <input
        value={value}
        inputMode={inputMode}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
        style={inputStyle}
      />
      {error && (
        <span className="mt-1 block text-xs" style={{ color: "var(--stayo-danger)" }}>
          {error}
        </span>
      )}
    </label>
  );
}

function TextArea({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <textarea
        value={value}
        rows={4}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
        style={inputStyle}
      />
    </label>
  );
}

function Chips<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string }>;
  value: T | null | undefined;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className="min-h-11 rounded-full border px-4 text-sm font-medium transition"
            style={{
              borderColor: active ? "var(--stayo-forest)" : "var(--stayo-border)",
              backgroundColor: active ? "var(--stayo-forest)" : "var(--stayo-surface)",
              color: active ? "var(--primary-foreground)" : "var(--stayo-ink)",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function ReviewSummaryRow({
  icon: Icon,
  title,
  primary,
  secondary,
  onEdit,
}: {
  icon: LucideIcon;
  title: string;
  primary: string;
  secondary: string;
  onEdit: () => void;
}) {
  return (
    <div
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 border-b py-4 last:border-b-0 sm:grid-cols-[13rem_minmax(0,1fr)_auto] sm:items-center sm:py-5"
      style={{ borderColor: "var(--stayo-border)" }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-full"
          style={{
            backgroundColor: "var(--stayo-surface-muted)",
            color: "var(--stayo-ink)",
          }}
        >
          <Icon className="size-4.5" aria-hidden="true" />
        </span>
        <h3 className="truncate text-sm font-semibold sm:text-base">{title}</h3>
      </div>
      <div className="col-start-2 min-w-0 sm:col-start-auto">
        <p className="text-sm font-medium sm:text-base">{primary}</p>
        <p className="mt-0.5 text-xs sm:text-sm" style={muted}>
          {secondary}
        </p>
      </div>
      <div className="row-start-1 col-start-3 sm:row-start-auto sm:col-start-auto">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-10 px-2 text-[var(--stayo-forest)]"
          onClick={onEdit}
        >
          Editar
        </Button>
      </div>
    </div>
  );
}

function formatReviewMoney(value: unknown): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "Limpeza a definir";
  return amount.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });
}

function reviewPropertyType(value: string): string {
  if (!value.trim()) return "Tipo a definir";
  return value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1);
}

function reviewBedrooms(value: string): string {
  if (!value.trim()) return "Quartos a definir";
  const count = Number(value);
  if (count === 0) return "Studio";
  if (count === 1) return "1 quarto";
  return `${value} quartos`;
}

function reviewPreparationLabel(cond: Cond): string {
  const option = String(cond.initial_cleaning_option ?? "");
  if (option === "owner_delivers") return "Proprietário entrega limpo";
  if (option === "stayo_initial") return "Limpeza de implantação STAYO";
  if (option === "stayo_post_construction") return "Limpeza pós-obra";
  if (
    option === "other" &&
    String(cond.initial_cleaning_other ?? "")
      .trim()
      .toLocaleLowerCase("pt-BR") === "limpeza comercial"
  ) {
    return "Limpeza comercial";
  }
  if (option === TBD) return "Preparação a definir";
  if (option === "other" && String(cond.initial_cleaning_other ?? "").trim()) {
    return String(cond.initial_cleaning_other).trim();
  }
  return "Preparação a definir";
}

function PropertyQuestions({
  implementationId,
  initialCondominiumId,
  v,
  set,
  flush,
}: {
  implementationId: string;
  initialCondominiumId: string | null;
  v: FormValues;
  set: (f: FormField, x: string) => void;
  flush: () => Promise<boolean>;
}) {
  const queryClient = useQueryClient();
  const condominiumsQ = useQuery(adminCondominiumsListQuery());
  const condominiums = condominiumsQ.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(initialCondominiumId);
  const [mode, setMode] = useState<"search" | "condo" | "standalone">(
    initialCondominiumId ? "condo" : v.address && !v.condominium_name ? "standalone" : "search",
  );
  const [search, setSearch] = useState(initialCondominiumId ? "" : v.condominium_name);
  const [creating, setCreating] = useState(false);
  const [newCondo, setNewCondo] = useState<CondominiumFormValues>(() => ({
    ...emptyCondominiumForm,
  }));
  const [newCondoError, setNewCondoError] = useState<string | null>(null);
  const [savingCondo, setSavingCondo] = useState(false);

  const selected = condominiums.find((item) => item.id === selectedId) ?? null;
  const normalize = (value: string | null | undefined) =>
    (value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .replace(/\s+/g, " ")
      .toLocaleLowerCase("pt-BR");
  const filtered = condominiums
    .filter((item) => {
      const term = normalize(search);
      return !term || normalize(`${item.name} ${item.city ?? ""}`).includes(term);
    })
    .slice(0, 6);

  const selectCondominium = async (condominium: AdminCondominium) => {
    setSavingCondo(true);
    try {
      await coreApi.implementations.update(implementationId, {
        condominiumId: condominium.id,
      });
      setSelectedId(condominium.id);
      setMode("condo");
      setSearch("");
      set("condominium_name", condominium.name);
      set("address", condominium.address ?? "");
      set("city", condominium.city ?? "");
      set("postal_code", condominium.postalCode ?? "");
      if (!(await flush())) {
        toast.error("Condomínio vinculado, mas o endereço ainda não sincronizou.");
      }
      void queryClient.invalidateQueries({ queryKey: ["implementations"] });
    } catch (error) {
      toast.error("Não foi possível vincular o condomínio", {
        description: error instanceof Error ? error.message : "Tente novamente.",
      });
    } finally {
      setSavingCondo(false);
    }
  };

  const chooseStandalone = async () => {
    setSavingCondo(true);
    try {
      await coreApi.implementations.update(implementationId, {
        condominiumId: null,
      });
      setSelectedId(null);
      setMode("standalone");
      set("condominium_name", "");
      await flush();
      void queryClient.invalidateQueries({ queryKey: ["implementations"] });
    } catch (error) {
      toast.error("Não foi possível atualizar o imóvel", {
        description: error instanceof Error ? error.message : "Tente novamente.",
      });
    } finally {
      setSavingCondo(false);
    }
  };

  const createCondominium = async () => {
    const name = newCondo.name.trim();
    if (!name) {
      setNewCondoError("Informe o nome do condomínio.");
      return;
    }
    const duplicate = condominiums.find(
      (item) =>
        normalize(item.name) === normalize(name) &&
        normalize(item.city) === normalize(newCondo.city),
    );
    if (duplicate) {
      setCreating(false);
      setNewCondoError(null);
      toast.info("Este condomínio já estava cadastrado. Ele foi selecionado.");
      await selectCondominium(duplicate);
      return;
    }

    setSavingCondo(true);
    setNewCondoError(null);
    try {
      const created = await adminApi.condominiums.create(inputFromForm(newCondo));
      queryClient.setQueryData<AdminCondominium[]>(
        ["admin", "condominiums", "list"],
        (current = []) =>
          [...current.filter((item) => item.id !== created.id), created].sort((a, b) =>
            a.name.localeCompare(b.name, "pt-BR"),
          ),
      );
      setCreating(false);
      setNewCondo({ ...emptyCondominiumForm });
      await selectCondominium(created);
      toast.success("Condomínio cadastrado");
    } catch (error) {
      setNewCondoError(
        error instanceof Error ? error.message : "Não foi possível cadastrar o condomínio.",
      );
    } finally {
      setSavingCondo(false);
    }
  };

  const bedroomsValue =
    v.property_type === "studio"
      ? "studio"
      : v.bedrooms
        ? Number(v.bedrooms) >= 4
          ? "4"
          : v.bedrooms
        : "";
  const capacityValue = v.capacity ? (Number(v.capacity) >= 8 ? "8" : v.capacity) : "";
  return (
    <div className="flex flex-col gap-4">
      <section
        className="rounded-[var(--radius-card)] border p-4 sm:p-5"
        style={{ ...inputStyle, backgroundColor: "var(--stayo-surface)" }}
      >
        <div className="mb-4">
          <h2 className="text-base font-semibold">Condomínio e localização</h2>
          <p className="mt-1 text-xs sm:text-sm" style={muted}>
            Use o cadastro mestre para reaproveitar o endereço e evitar informações duplicadas.
          </p>
        </div>

        {mode === "condo" && selected ? (
          <div className="rounded-xl border p-3.5" style={{ borderColor: "var(--stayo-border)" }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{selected.name}</p>
                <p
                  className="mt-1 flex items-center gap-1.5 text-xs font-medium"
                  style={{
                    color: selected.address ? "var(--stayo-forest)" : "var(--stayo-ink-muted)",
                  }}
                >
                  {selected.address && <Check className="size-3.5" />}
                  {selected.address
                    ? "Endereço já cadastrado"
                    : "Endereço pendente no cadastro do condomínio"}
                </p>
                {(selected.address || selected.city) && (
                  <p className="mt-1.5 text-sm" style={muted}>
                    {[selected.address, selected.city, selected.state].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-10"
                onClick={() => setMode("search")}
              >
                Trocar
              </Button>
            </div>
          </div>
        ) : mode === "standalone" ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">Imóvel sem condomínio</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => setMode("search")}>
                Buscar condomínio
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_140px]">
              <TextField label="Endereço" value={v.address} onChange={(x) => set("address", x)} />
              <TextField label="Cidade" value={v.city} onChange={(x) => set("city", x)} />
              <div className="min-w-0 space-y-1.5">
                <span className="text-sm">CEP</span>
                <PostalCodeInput
                  value={v.postal_code}
                  onChange={(x) => set("postal_code", x)}
                  onAddress={({ street, city }) => {
                    if (street) set("address", street);
                    if (city) set("city", city);
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <label className="block">
              <span className="sr-only">Buscar condomínio cadastrado</span>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar condomínio cadastrado..."
                className={inputClass}
                style={inputStyle}
                autoComplete="off"
              />
            </label>
            {condominiumsQ.isPending ? (
              <p className="flex items-center gap-2 py-2 text-sm" style={muted}>
                <Loader2 className="size-4 animate-spin" /> Buscando condomínios…
              </p>
            ) : condominiumsQ.isError ? (
              <p className="text-sm" style={{ color: "var(--stayo-danger)" }}>
                Não foi possível carregar os condomínios.
              </p>
            ) : filtered.length ? (
              <div
                className="divide-y overflow-hidden rounded-xl border"
                style={{ borderColor: "var(--stayo-border)" }}
              >
                {filtered.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={savingCondo}
                    onClick={() => void selectCondominium(item)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition hover:bg-black/[0.025] disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{item.name}</span>
                      <span className="block truncate text-xs" style={muted}>
                        {[item.address, item.city].filter(Boolean).join(" · ") ||
                          "Endereço a completar"}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0" style={muted} />
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-1 text-sm" style={muted}>
                Nenhum condomínio encontrado.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button
                type="button"
                className="min-h-10 text-sm font-semibold"
                style={{ color: "var(--stayo-forest)" }}
                onClick={() => setCreating((current) => !current)}
              >
                + Cadastrar novo condomínio
              </button>
              <button
                type="button"
                disabled={savingCondo}
                className="min-h-10 text-sm underline-offset-4 hover:underline disabled:opacity-60"
                style={muted}
                onClick={() => void chooseStandalone()}
              >
                Imóvel sem condomínio
              </button>
            </div>

            {creating && (
              <div
                className="mt-1 rounded-xl border p-4"
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--stayo-surface) 96%, var(--stayo-forest))",
                  borderColor: "var(--stayo-border)",
                }}
              >
                <div className="mb-3">
                  <p className="font-semibold">Novo condomínio</p>
                  <p className="mt-0.5 text-xs" style={muted}>
                    O cadastro ficará disponível para as próximas implantações.
                  </p>
                </div>
                <CondominiumForm
                  values={newCondo}
                  onChange={setNewCondo}
                  nameError={newCondoError}
                />
                <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    disabled={savingCondo}
                    className="bg-[var(--stayo-forest)] text-[var(--primary-foreground)] hover:bg-[var(--stayo-forest)]/90"
                    onClick={() => void createCondominium()}
                  >
                    {savingCondo && <Loader2 className="size-4 animate-spin" />}
                    Cadastrar e selecionar
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {(mode === "condo" || mode === "standalone") && (
        <section
          className="rounded-[var(--radius-card)] border p-4 sm:p-5"
          style={{ ...inputStyle, backgroundColor: "var(--stayo-surface)" }}
        >
          <h2 className="mb-4 text-base font-semibold">Identificação</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            {mode === "condo" && (
              <>
                <TextField
                  label="Torre / bloco"
                  value={v.tower}
                  onChange={(x) => set("tower", x)}
                />
                <TextField label="Unidade" value={v.unit} onChange={(x) => set("unit", x)} />
              </>
            )}
            <div className={mode === "standalone" ? "sm:col-span-3" : ""}>
              <TextField
                label="Nome / apelido"
                value={v.nickname}
                onChange={(x) => set("nickname", x)}
              />
            </div>
          </div>
        </section>
      )}

      <section
        className="rounded-[var(--radius-card)] border p-4 sm:p-5"
        style={{ ...inputStyle, backgroundColor: "var(--stayo-surface)" }}
      >
        <h2 className="mb-4 text-base font-semibold">Características</h2>
        <div className="grid gap-5 lg:grid-cols-3">
          <Question title="Tipo">
            <Chips
              label="Tipo"
              value={v.property_type || null}
              onChange={(x) => set("property_type", x === "nsei" ? "" : x)}
              options={[
                { value: "apartamento", label: "Apartamento" },
                { value: "casa", label: "Casa" },
                { value: "studio", label: "Studio" },
                { value: "outro", label: "Outro" },
                { value: "nsei", label: "Não sei" },
              ]}
            />
          </Question>
          <Question title="Quartos">
            <Chips
              label="Quartos"
              value={bedroomsValue || null}
              onChange={(x) => {
                if (x === "studio") {
                  set("property_type", "studio");
                  set("bedrooms", "0");
                } else set("bedrooms", x === "nsei" ? "" : x);
              }}
              options={[
                { value: "studio", label: "Studio" },
                { value: "1", label: "1" },
                { value: "2", label: "2" },
                { value: "3", label: "3" },
                { value: "4", label: "4+" },
                { value: "nsei", label: "Não sei" },
              ]}
            />
          </Question>
          <Question title="Capacidade de hóspedes">
            <Chips
              label="Capacidade"
              value={capacityValue || null}
              onChange={(x) => set("capacity", x === "nsei" ? "" : x)}
              options={[
                { value: "2", label: "2" },
                { value: "4", label: "4" },
                { value: "6", label: "6" },
                { value: "8", label: "8+" },
                { value: "nsei", label: "Não sei" },
              ]}
            />
          </Question>
        </div>
      </section>
    </div>
  );
}

const TBD = "tbd";

function ProposalBlocks({
  cond,
  setC,
  proposalOptions,
  onProposalOptionsChange,
  proposalsPending,
}: {
  cond: Cond;
  setC: (patch: Cond) => void;
  proposalOptions: ProposalItemOption[];
  onProposalOptionsChange: (options: ProposalItemOption[]) => void;
  proposalsPending: boolean;
}) {
  const num = (value: unknown) =>
    value === null || value === undefined || value === "" ? "" : String(value);
  const money = (value: unknown) =>
    value === null || value === undefined || value === ""
      ? ""
      : Number(value).toLocaleString("pt-BR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  const boolChoice = cond.exclusivity === true ? "sim" : cond.exclusivity === false ? "nao" : null;
  const duration = proposalNumberChoice(cond.duration_months, [6, 12]);
  const notice = proposalNumberChoice(cond.notice_period_days, [30, 60]);
  const preparationValue =
    cond.initial_cleaning_option === "other" &&
    String(cond.initial_cleaning_other ?? "")
      .trim()
      .toLocaleLowerCase("pt-BR") === "limpeza comercial"
      ? "commercial_cleaning"
      : (cond.initial_cleaning_option as string | undefined);
  const cleaningLabel =
    cond.turnover_cleaning_fee == null
      ? "Limpeza comercial · a definir"
      : `Limpeza comercial · R$ ${money(cond.turnover_cleaning_fee)}`;

  const setPreparation = (value: string) => {
    if (value === "commercial_cleaning") {
      setC({
        initial_cleaning_option: "other",
        initial_cleaning_other: "Limpeza comercial",
      });
      return;
    }
    setC({ initial_cleaning_option: value, initial_cleaning_other: null });
  };

  return (
    <section
      className="rounded-[var(--radius-card)] border p-4 sm:p-6"
      style={{ ...inputStyle, backgroundColor: "var(--stayo-surface)" }}
    >
      <div className="flex flex-col gap-5">
        <div>
          <h2 className="text-lg font-semibold">Padrão STAYO</h2>
          <p className="mt-1 text-sm" style={muted}>
            Estes valores já vêm confirmados para uma nova implantação e podem ser ajustados aqui.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Taxa de administração</span>
            <div className="relative">
              <input
                aria-label="Taxa de administração"
                key={num(cond.administration_fee)}
                inputMode="decimal"
                defaultValue={num(cond.administration_fee)}
                onBlur={(event) => {
                  const value = Number(event.target.value.replace(",", "."));
                  if (!Number.isFinite(value) || value < 0 || value > 100) {
                    toast.error("Informe uma taxa de administração entre 0 e 100%.");
                    event.target.value = num(cond.administration_fee);
                    return;
                  }
                  setC({
                    administration_fee: event.target.value.trim() === "" ? null : value,
                  });
                }}
                className={`${inputClass} pr-10`}
                style={inputStyle}
              />
              <span
                className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-medium"
                style={muted}
              >
                %
              </span>
            </div>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Limpeza comercial</span>
            <div className="relative">
              <span
                className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-medium"
                style={muted}
              >
                R$
              </span>
              <input
                aria-label="Limpeza comercial"
                key={money(cond.turnover_cleaning_fee)}
                inputMode="decimal"
                defaultValue={money(cond.turnover_cleaning_fee)}
                onBlur={(event) => {
                  const raw = event.target.value.trim();
                  if (raw && !validMoney(raw)) {
                    toast.error("Confira o valor da limpeza comercial.");
                    event.target.value = money(cond.turnover_cleaning_fee);
                    return;
                  }
                  const value = parseBRLInput(raw);
                  setC({
                    turnover_cleaning_fee: raw === "" ? null : value,
                  });
                }}
                className={`${inputClass} pl-10`}
                style={inputStyle}
              />
            </div>
          </label>
        </div>

        <div className="border-t pt-5" style={{ borderColor: "var(--stayo-border)" }}>
          <Question title="Preparação para operação">
            <p className="text-sm" style={muted}>
              Como o imóvel será entregue para iniciar a operação?
            </p>
            <Chips
              label="Preparação para operação"
              value={preparationValue}
              onChange={setPreparation}
              options={[
                {
                  value: "owner_delivers",
                  label: "Proprietário entrega limpo",
                },
                {
                  value: "stayo_initial",
                  label: "Limpeza de implantação STAYO",
                },
                { value: "commercial_cleaning", label: cleaningLabel },
                { value: "stayo_post_construction", label: "Limpeza pós-obra" },
                { value: TBD, label: "A definir" },
              ]}
            />
            {preparationValue === "commercial_cleaning" && (
              <p className="text-xs" style={muted}>
                Usa o mesmo valor de Limpeza comercial acima; não há um segundo valor para
                preencher.
              </p>
            )}
          </Question>
        </div>

        <div className="border-t pt-5" style={{ borderColor: "var(--stayo-border)" }}>
          <h2 className="mb-4 text-lg font-semibold">Contrato</h2>
          <div className="grid gap-5 lg:grid-cols-3">
            <Question title="Exclusividade">
              <Chips
                label="Exclusividade"
                value={
                  boolChoice ?? (cond.exclusivity === null && "exclusivity" in cond ? TBD : null)
                }
                onChange={(value) =>
                  setC({
                    exclusivity: value === "sim" ? true : value === "nao" ? false : null,
                  })
                }
                options={[
                  { value: "sim", label: "Sim" },
                  { value: "nao", label: "Não" },
                  { value: TBD, label: "A definir" },
                ]}
              />
            </Question>
            <Question title="Vigência">
              <NumberChoice
                value={duration}
                current={num(cond.duration_months)}
                unit="meses"
                presets={["6", "12"]}
                onChange={(value) => setC({ duration_months: value })}
              />
            </Question>
            <Question title="Aviso prévio">
              <NumberChoice
                value={notice}
                current={num(cond.notice_period_days)}
                unit="dias"
                presets={["30", "60"]}
                onChange={(value) => setC({ notice_period_days: value })}
              />
            </Question>
          </div>
        </div>

        <details className="border-t pt-5" style={{ borderColor: "var(--stayo-border)" }}>
          <summary className="cursor-pointer text-sm font-semibold">
            Condições e serviços adicionais
            <span className="ml-2 font-normal" style={muted}>
              ({proposalOptions.filter((item) => item.included).length} serviços selecionados)
            </span>
          </summary>
          <p className="mt-1 text-xs" style={muted}>
            Itens menos frequentes continuam disponíveis aqui e na edição avançada.
          </p>
          <div className="mt-5 flex flex-col gap-5">
            <Question title="Enxoval">
              <Chips
                label="Enxoval"
                value={cond.linen_mode as string}
                onChange={(value) => setC({ linen_mode: value })}
                options={[
                  { value: "complete", label: "Já possui completo" },
                  { value: "partial", label: "Possui parcialmente" },
                  {
                    value: "stayo_supplier",
                    label: "Fornecedor indicado pela STAYO",
                  },
                  { value: TBD, label: "A decidir" },
                ]}
              />
            </Question>
            <Question title="Assessoria">
              <Chips
                label="Assessoria"
                value={cond.advisory_mode as string}
                onChange={(value) => setC({ advisory_mode: value })}
                options={[
                  {
                    value: "implementation_only",
                    label: "Somente implantação",
                  },
                  { value: "full", label: "Completa" },
                  { value: TBD, label: "A decidir" },
                ]}
              />
            </Question>
            <Question title="Uso próprio pelo proprietário">
              <Chips
                label="Uso próprio pelo proprietário"
                value={cond.owner_use_limit_mode as string}
                onChange={(value) => setC({ owner_use_limit_mode: value })}
                options={[
                  { value: "unlimited", label: "Sem limite" },
                  { value: "limited", label: "Com limite" },
                  { value: TBD, label: "A definir" },
                ]}
              />
              {cond.owner_use_limit_mode === "limited" && (
                <div className="grid gap-3 pt-1 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium">Quantidade de dias</span>
                    <div className="flex items-center gap-2">
                      <input
                        key={num(cond.owner_use_limit_days)}
                        inputMode="numeric"
                        defaultValue={num(cond.owner_use_limit_days)}
                        onBlur={(event) => {
                          const value = Number.parseInt(event.target.value, 10);
                          setC({
                            owner_use_limit_days: Number.isNaN(value) ? null : Math.max(0, value),
                          });
                        }}
                        className={inputClass}
                        style={inputStyle}
                      />
                      <span className="text-sm">dias</span>
                    </div>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-sm font-medium">Período</span>
                    <input
                      key={num(cond.owner_use_limit_period)}
                      defaultValue={num(cond.owner_use_limit_period)}
                      onBlur={(event) =>
                        setC({
                          owner_use_limit_period: event.target.value.trim() || null,
                        })
                      }
                      placeholder="Ex.: por ano"
                      className={inputClass}
                      style={inputStyle}
                    />
                  </label>
                </div>
              )}
            </Question>
            <Question title="Cessão do imóvel a terceiros">
              <Chips
                label="Cessão do imóvel a terceiros"
                value={cond.assignment_mode as string}
                onChange={(value) => setC({ assignment_mode: value })}
                options={[
                  { value: "allowed", label: "Permitida" },
                  { value: "not_allowed", label: "Não permitida" },
                  { value: TBD, label: "A definir" },
                ]}
              />
            </Question>
            <GuidedServices
              options={proposalOptions}
              onChange={onProposalOptionsChange}
              pending={proposalsPending}
            />
          </div>
        </details>
      </div>
    </section>
  );
}

function GuidedServices({
  options,
  onChange,
  pending,
}: {
  options: ProposalItemOption[];
  onChange: (options: ProposalItemOption[]) => void;
  pending: boolean;
}) {
  const [addingOther, setAddingOther] = useState(false);
  const [otherName, setOtherName] = useState("");
  const [otherValue, setOtherValue] = useState("");
  const byTemplate = new Map(options.map((option) => [option.templateKey, option]));
  const custom = options.filter((option) => !option.templateKey);
  const toggleTemplate = (key: string, checked: boolean) => {
    const existing = byTemplate.get(key);
    if (existing) {
      onChange(
        options.map((option) => (option === existing ? { ...option, included: checked } : option)),
      );
      return;
    }
    const template = PROPOSAL_ITEM_TEMPLATES.find((item) => item.key === key);
    if (template && checked) onChange([...options, optionFromTemplate(template)]);
  };
  const addOther = () => {
    const value = parseBRLInput(otherValue);
    if (!otherName.trim() || !validMoney(otherValue.trim()) || value <= 0) {
      toast.error("Informe um serviço e um valor válido maior que zero.");
      return;
    }
    onChange([
      ...options,
      {
        description: otherName.trim(),
        quantity: 1,
        unitValue: value,
        discount: 0,
        included: true,
        optional: false,
        templateKey: null,
        details: "",
        scope: [],
        pricing: "fixed",
      },
    ]);
    setOtherName("");
    setOtherValue("");
    setAddingOther(false);
  };
  return (
    <Question title="Serviços desta proposta">
      <p className="text-sm" style={muted}>
        Selecione apenas o que fará parte desta versão.
      </p>
      {pending ? (
        <p className="text-sm" style={muted}>
          Carregando serviços…
        </p>
      ) : (
        <div className="space-y-2">
          {PROPOSAL_ITEM_TEMPLATES.map((template) => {
            const option = byTemplate.get(template.key);
            return (
              <label
                key={template.key}
                className="flex min-h-14 items-center gap-3 rounded-[var(--radius-control)] border p-3"
                style={inputStyle}
              >
                <Checkbox
                  className="size-5"
                  checked={Boolean(option?.included)}
                  onCheckedChange={(checked) => toggleTemplate(template.key, checked === true)}
                />
                <span className="min-w-0 flex-1 text-sm font-medium">
                  {option?.description ?? template.description}
                </span>
                <span className="shrink-0 text-sm tabular-nums">
                  {(option?.unitValue ?? template.unitValue).toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                  })}
                </span>
              </label>
            );
          })}
          {custom.map((option, index) => (
            <label
              key={`${option.description}-${index}`}
              className="flex min-h-14 items-center gap-3 rounded-[var(--radius-control)] border p-3"
              style={inputStyle}
            >
              <Checkbox
                className="size-5"
                checked={option.included}
                onCheckedChange={(checked) =>
                  onChange(
                    options.map((item) =>
                      item === option ? { ...item, included: checked === true } : item,
                    ),
                  )
                }
              />
              <span className="min-w-0 flex-1 text-sm font-medium">{option.description}</span>
              <span className="shrink-0 text-sm tabular-nums">
                {option.unitValue.toLocaleString("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                })}
              </span>
            </label>
          ))}
        </div>
      )}
      {addingOther ? (
        <div
          className="grid gap-3 rounded-[var(--radius-control)] border p-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end"
          style={inputStyle}
        >
          <TextField label="Nome do serviço" value={otherName} onChange={setOtherName} />
          <TextField
            label="Valor (R$)"
            value={otherValue}
            inputMode="decimal"
            onChange={setOtherValue}
          />
          <Button
            type="button"
            className="min-h-12"
            disabled={!otherName.trim() || !otherValue.trim()}
            onClick={addOther}
          >
            Adicionar
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 self-start"
          onClick={() => setAddingOther(true)}
        >
          Outro serviço
        </Button>
      )}
    </Question>
  );
}

function NumberChoice({
  value,
  current,
  unit,
  presets,
  onChange,
}: {
  value: string | null;
  current: string;
  unit: string;
  presets: string[];
  onChange: (value: number | null) => void;
}) {
  const [other, setOther] = useState(value === "outro");
  useEffect(() => setOther(value === "outro"), [value]);
  return (
    <div className="flex flex-col gap-3">
      <Chips
        label={unit}
        value={other ? "outro" : (value ?? null)}
        onChange={(choice) => {
          if (choice === "outro") {
            setOther(true);
            return;
          }
          setOther(false);
          onChange(choice === TBD ? null : Number(choice));
        }}
        options={[
          ...presets.map((preset) => ({
            value: preset,
            label: preset + " " + unit,
          })),
          { value: "outro", label: "Outro" },
          { value: TBD, label: "A definir" },
        ]}
      />
      {other && (
        <label className="flex max-w-52 items-center gap-2">
          <span className="sr-only">Outro período em {unit}</span>
          <input
            key={current}
            inputMode="numeric"
            defaultValue={current}
            onBlur={(event) => {
              const parsed = Number.parseInt(event.target.value, 10);
              onChange(Number.isNaN(parsed) ? null : Math.max(0, parsed));
            }}
            className={inputClass}
            style={inputStyle}
          />
          <span className="text-sm">{unit}</span>
        </label>
      )}
    </div>
  );
}

/** Estado real da ficha (o mesmo da lista e do cabeçalho), não um "Rascunho" fixo. */
function JourneyStateText({ implementation }: { implementation: ImplementationProject }) {
  const draft = useQuery({
    queryKey: ["opportunity-draft-state", implementation.id],
    queryFn: () => getOpportunityDraftState(implementation.id),
  });
  const proposals = useQuery({
    queryKey: ["commercial-proposals", implementation.id],
    queryFn: () => commercialProposalsApi.list(implementation.id),
  });
  if (draft.isError || proposals.isError) return <>Jornada indisponível</>;
  if (!draft.data || !proposals.data) return <>…</>;
  return (
    <>
      {journeyLabel({
        status: implementation.status,
        isDraft: draft.data.isDraft,
        proposal: proposalStage(proposals.data),
      })}
    </>
  );
}
