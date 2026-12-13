import { UserRound, House, ListChecks } from "lucide-react";
import type { PendingEntry } from "./FichaSummary";
import type { FichaSection } from "../../../lib/ficha-next-action";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  History,
  Pencil,
  Settings2,
} from "lucide-react";
import { useImperativeHandle, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { commercialProposalsApi } from "@/lib/api/commercial-proposals";
import {
  CommercialConflict,
  commercialPreview,
  conditionsQuery,
  publicationDetails,
  publishReviewedConditions,
  type PublicationDetails,
  type CommercialReview,
  type Conditions,
  type ConditionsPatch,
} from "@/lib/api/commercial-conditions";
import { useCommercialDraft, type CommercialCloseGuard } from "../useCommercialDraft";
import { PRICING_LABELS, resolvePricing } from "@/lib/proposal-pricing";
import {
  INITIAL_CLEANING_LABELS,
  LINEN_CHOICES,
  conditionSections,
  contractRowToSnapshot,
  formatPercent,
  snapshotConditionsToRow,
  type InitialCleaningOption,
  type TurnoverPayer,
} from "../../../lib/contract-conditions";
import { formatBRL } from "../../../lib/money";
import { ImplementationDecisionsPanel } from "../ImplementationDecisionsPanel";
import { ProposalTab } from "../ProposalTab";
import {
  STANDARD_KEYS,
  STANDARD_LABELS,
  conditionsComplete,
  formatStandardValue,
  initialStandardPatch,
  resetToStandardPatch,
  standardExceptions,
  type StandardKey,
} from "../../../lib/commercial-standard";
import { INITIAL_CLEANING_CHOICES } from "../../../lib/contract-conditions";
import { ContractDocumentDialog } from "./ContractDocumentDialog";
import { AuthorizationLetterDialog } from "./AuthorizationLetterDialog";

const muted = { color: "var(--stayo-ink-muted)" };
const navy = { color: "var(--stayo-navy)" };
const border = { borderColor: "var(--stayo-border)" };
const display = {
  fontFamily: "Outfit, var(--stayo-font-ui), sans-serif",
  letterSpacing: "-0.01em",
  color: "var(--stayo-navy)",
};
const TBD = "A definir";

type Row = {
  label: string;
  value: string | null | undefined;
  detail?: string | null | undefined;
  quick?: QuickKey;
  paid?: boolean | undefined;
  open?: Pop;
  exception?: StandardKey[] | undefined;
};
type Pop = "decisions" | "services" | "terms";
const POP_TITLE: Record<Pop, [string, string]> = {
  decisions: ["Decisões da implantação", "Salve as decisões da implantação no rascunho interno."],
  services: ["Itens da implantação", "Salve o rascunho e volte à ficha para revisar a publicação."],
  terms: [
    "Objeto e responsabilidades",
    "Defina as responsabilidades e salve o rascunho antes de publicar.",
  ],
};

function Block({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section
      className="overflow-hidden rounded-2xl border bg-white shadow-[0_1px_2px_rgba(11,49,80,0.04),0_8px_24px_-16px_rgba(11,49,80,0.18)]"
      style={border}
    >
      <h3
        className="flex items-center gap-3 border-b px-4 py-3 text-base font-semibold sm:px-5"
        style={{ ...border, ...display, backgroundColor: "var(--ficha-subtle)" }}
      >
        <span
          className="grid size-8 shrink-0 place-items-center rounded-lg"
          style={{ backgroundColor: "var(--ficha-icon-bg)", color: "var(--ficha-icon-fg)" }}
        >
          {icon}
        </span>
        {title}
      </h3>
      <ul className="px-2 py-1 sm:px-3">{children}</ul>
    </section>
  );
}

function ValueLine({
  row,
  onEdit,
  onReset,
}: {
  row: Row;
  onEdit: () => void;
  onReset?: ((keys: StandardKey[]) => void) | undefined;
}) {
  const value = row.value ?? TBD;
  return (
    <li className="border-b last:border-b-0" style={border}>
      {row.exception && row.exception.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-2 pt-2 text-[11px]">
          <span
            className="rounded-full px-2 py-0.5 font-medium"
            style={{ backgroundColor: "var(--ficha-pending-bg)", color: "var(--ficha-pending-fg)" }}
          >
            Exceção deste imóvel
          </span>
          <button
            type="button"
            className="min-h-8 underline underline-offset-2"
            style={navy}
            onClick={() => row.exception && onReset?.(row.exception)}
          >
            voltar ao padrão
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Editar ${row.label}`}
        className="group grid min-h-14 w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-2.5 text-left text-sm transition-colors hover:bg-[var(--ficha-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--stayo-navy)]/30 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]"
      >
        <span
          className="text-xs font-medium uppercase tracking-wide sm:text-sm sm:normal-case sm:tracking-normal"
          style={muted}
        >
          {row.label}
        </span>
        <span className="col-start-1 row-start-2 flex min-w-0 flex-col sm:col-start-2 sm:row-start-1">
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="truncate text-[0.95rem] font-semibold tabular-nums"
              style={row.value ? navy : { color: "var(--ficha-pending-fg)" }}
            >
              {value}
            </span>
            {row.paid && (
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--stayo-forest-soft)",
                  color: "var(--stayo-forest)",
                }}
              >
                Pago
              </span>
            )}
          </span>
          {row.detail && row.detail !== row.value && (
            <span className="truncate text-xs" style={muted}>
              {row.detail}
            </span>
          )}
        </span>
        <span
          className="row-span-2 grid size-9 place-items-center rounded-full opacity-60 transition group-hover:bg-white group-hover:opacity-100 sm:row-span-1"
          style={navy}
          aria-hidden
        >
          <Pencil className="size-4" />
        </span>
      </button>
    </li>
  );
}

type QuickKey =
  | "administration_fee"
  | "turnover_cleaning_fee"
  | "initial_cleaning_fee"
  | "duration_months"
  | "implementation";
type PaidMap = Record<string, { paid: boolean; paid_at?: string | null }>;

const QUICK: Record<
  QuickKey,
  { title: string; kind: "percent" | "money" | "months" | "none"; payable: boolean }
> = {
  administration_fee: { title: "Taxa de administração", kind: "percent", payable: false },
  turnover_cleaning_fee: { title: "Taxa de limpeza", kind: "money", payable: true },
  initial_cleaning_fee: { title: "Preparação inicial", kind: "money", payable: true },
  duration_months: { title: "Vigência", kind: "months", payable: false },
  implementation: { title: "Valor de implantação", kind: "none", payable: true },
};

function QuickEditDialog({
  implementationId,
  field,
  row,
  onClose,
  onNewVersion,
  closeGuard,
  blocked,
}: {
  implementationId: string;
  field: QuickKey;
  row: Conditions | null;
  onClose: () => void;
  onNewVersion: () => void;
  closeGuard: CommercialCloseGuard;
  blocked: boolean;
}) {
  // Congelar a leitura que deu origem à edição, mesmo se a consulta atualizar em segundo plano.
  const [original] = useState(row);
  const cfg = QUICK[field];
  const paidMap = (original?.paid_items ?? {}) as PaidMap;
  const prior = paidMap[field];
  const raw = field === "implementation" ? null : (original?.[field] ?? null);
  const choiceKey =
    field === "turnover_cleaning_fee"
      ? "turnover_cleaning_payer"
      : field === "initial_cleaning_fee"
        ? "initial_cleaning_option"
        : null;
  const initialChoice = choiceKey ? (original?.[choiceKey] ?? "") : "";
  const [choice, setChoice] = useState(initialChoice);
  const [paid, setPaid] = useState(Boolean(prior?.paid));
  const [paidAt, setPaidAt] = useState(prior?.paid_at ?? "");
  const initialText =
    raw == null
      ? ""
      : cfg.kind === "money"
        ? formatMoneyText(Math.round(raw * 100))
        : String(raw).replace(".", ",");
  const [text, setText] = useState(initialText);
  const patch: ConditionsPatch = {};
  let invalid = false;
  if (field !== "implementation" && text !== initialText) {
    const cents = parseMoneyText(text);
    const value =
      text.trim() === ""
        ? null
        : cfg.kind === "money"
          ? cents == null
            ? NaN
            : cents / 100
          : Number(text.replace(",", "."));
    invalid =
      value != null &&
      (!Number.isFinite(value) ||
        value < 0 ||
        (cfg.kind === "months" &&
          (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < 1)) ||
        (cfg.kind === "percent" && (value > 100 || !/^\d+([.,]\d{1,2})?$/.test(text))));
    if (value !== raw) patch[field] = value;
  }
  if (choiceKey && choice !== initialChoice) patch[choiceKey] = choice;
  if (
    cfg.payable &&
    (paid !== Boolean(prior?.paid) || (paid && paidAt !== (prior?.paid_at ?? "")))
  ) {
    patch.paid_items = { ...paidMap, [field]: { paid, paid_at: paid ? paidAt || null : null } };
  }
  const dirty = Object.keys(patch).length > 0;
  const { saving, save, error } = useCommercialDraft(implementationId, dirty, closeGuard);
  const close = (next = onClose) => {
    if (closeGuard.current?.() ?? true) next();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{cfg.title}</DialogTitle>
          <DialogDescription>
            O rascunho fica na ficha até você revisar e publicar a versão.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={saving || blocked} className="flex flex-col gap-4">
          {field === "turnover_cleaning_fee" && (
            <div className="flex flex-col gap-1.5">
              <Label>Quem paga</Label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["guest", "Hóspede"],
                    ["owner", "Proprietário"],
                  ] as const
                ).map(([v, l]) => (
                  <Button
                    key={v}
                    type="button"
                    className="h-11"
                    variant={choice === v ? "default" : "outline"}
                    onClick={() => setChoice(v)}
                  >
                    {l}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {field === "initial_cleaning_fee" && (
            <div className="flex flex-col gap-1.5">
              <Label>Tipo de preparação</Label>
              <div className="grid gap-2">
                {INITIAL_CLEANING_CHOICES.filter(
                  (o) => o.value !== "tbd" && o.value !== "other",
                ).map((o) => (
                  <Button
                    key={o.value}
                    type="button"
                    className="h-11 justify-start"
                    variant={choice === o.value ? "default" : "outline"}
                    onClick={() => setChoice(o.value)}
                  >
                    {o.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {cfg.kind === "money" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="qe-value">Valor</Label>
              <MoneyInput id="qe-value" value={text} onValueChange={setText} />
            </div>
          )}
          {(cfg.kind === "percent" || cfg.kind === "months") && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="qe-value">
                {cfg.kind === "percent" ? "Percentual (%)" : "Meses"}
              </Label>
              <Input
                id="qe-value"
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          )}
          {cfg.kind === "none" && (
            <p className="text-sm" style={muted}>
              O valor é a soma dos serviços com preço fixo.{" "}
              <button
                type="button"
                className="underline"
                style={navy}
                onClick={() => close(onNewVersion)}
              >
                Editar itens da implantação
              </button>
            </p>
          )}
          {cfg.payable && (
            <div className="flex flex-col gap-3 rounded-lg border p-3" style={border}>
              <label
                className="flex items-center justify-between gap-3 text-sm font-medium"
                style={navy}
              >
                Já foi pago pelo proprietário
                <Switch checked={paid} onCheckedChange={setPaid} />
              </label>
              {paid && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="qe-date">Data do pagamento (opcional)</Label>
                  <Input
                    id="qe-date"
                    type="date"
                    value={paidAt}
                    onChange={(e) => setPaidAt(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}
        </fieldset>
        <DialogFooter>
          <span role="status" className="mr-auto self-center text-xs" style={muted}>
            {blocked ? "Confira a conexão antes de salvar." : invalid ? "Valor inválido" : error}
          </span>
          <Button type="button" variant="outline" disabled={saving} onClick={() => close()}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={!dirty || invalid || saving || blocked}
            onClick={async () => {
              if (await save(original, patch)) onClose();
            }}
          >
            {saving ? "Salvando…" : "Salvar rascunho"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PublicationSummary({
  conditions,
  details,
}: {
  conditions: Conditions | null;
  details: PublicationDetails;
}) {
  const sections = conditionSections({
    ...contractRowToSnapshot(conditions),
    linenMissingItems: details.linen,
  });
  return (
    <details className="min-w-0 space-y-2 rounded-lg border px-3 py-2 text-sm" style={border}>
      <summary className="cursor-pointer font-medium">
        {[details.project.code, details.project.nickname].filter(Boolean).join(" · ")} · Conferir
        condições e textos
      </summary>
      {sections.map((section) => (
        <div key={section.key}>
          <strong>{section.title}</strong>
          {section.items.map((item) => (
            <p key={item.label}>
              {item.label} · {item.value} {item.help}
            </p>
          ))}
        </div>
      ))}
      {details.terms.map((term, index) => (
        <p key={index}>
          {term.label} ·{" "}
          {term.charge_type === "percentage" ? formatPercent(term.value) : formatBRL(term.value)}
          {term.optional && " · Opcional"} {term.notes}
        </p>
      ))}
      {details.linen.map((item, index) => (
        <p key={index}>
          Enxoval · {item.qty} × {item.name} ·{" "}
          {item.unitCost == null ? TBD : formatBRL(item.unitCost)} por unidade
        </p>
      ))}
      {details.blocks.map((block, index) => (
        <div key={index}>
          <strong>{block.title}</strong>
          <p className="whitespace-pre-line">{block.body}</p>
        </div>
      ))}
    </details>
  );
}

type CommercialProps = {
  implementationId: string;
  onNewVersion: () => void;
  onHistory: () => void;
  extras?: ReactNode;
  nextSteps?: PendingEntry[];
  onGoSection: (s: FichaSection) => void;
  closeGuard?: CommercialCloseGuard;
};

export function FichaCommercial(props: CommercialProps) {
  return <CommercialWorkspace key={props.implementationId} {...props} />;
}

function CommercialWorkspace({
  implementationId,
  onHistory,
  extras,
  nextSteps = [],
  onGoSection,
  closeGuard,
}: CommercialProps) {
  const qc = useQueryClient();
  const [quick, setQuick] = useState<QuickKey | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);
  const [review, setReview] = useState<CommercialReview | null>(null);
  const [publishing, setPublishing] = useState(false);
  const publishingRef = useRef(false);
  const proposalCloseRef = useRef<(() => boolean) | null>(null);
  const { save, saving } = useCommercialDraft(implementationId, false);
  useImperativeHandle(
    closeGuard,
    () => () => !saving && !publishingRef.current && (proposalCloseRef.current?.() ?? true),
    [saving],
  );

  const q = useQuery(conditionsQuery(implementationId));
  const versions = useQuery({
    queryKey: ["commercial-proposals", implementationId],
    queryFn: () => commercialProposalsApi.list(implementationId),
    retry: 1,
  });
  const details = useQuery({
    queryKey: ["commercial-publication-details", implementationId, review?.commandId],
    queryFn: () => publicationDetails(implementationId),
    enabled: !!review,
    staleTime: "static",
    gcTime: 0,
    retry: 1,
  });
  const unavailable = q.isError || versions.isError;
  const retry = (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      Não foi possível carregar as condições ou o histórico comercial.
      <Button
        variant="outline"
        disabled={q.isFetching || versions.isFetching}
        onClick={() => {
          void q.refetch();
          void versions.refetch();
        }}
      >
        Tentar novamente
      </Button>
    </div>
  );
  if (q.data === undefined || versions.data === undefined) {
    return unavailable ? (
      retry
    ) : (
      <p className="text-sm" style={muted}>
        Carregando condições…
      </p>
    );
  }
  const preview = commercialPreview(implementationId, q.data, versions.data);
  const snap = preview.published?.snapshot;
  const cc = snap?.contractConditions;
  const snapRow: ConditionsPatch | null = cc
    ? {
        ...snapshotConditionsToRow(cc),
        initial_cleaning_fee: cc.initialCleaningFee ?? null,
        initial_cleaning_cost_bearer: cc.initialCleaningCostBearer ?? null,
        assignment_notice_days: cc.assignmentNoticeDays ?? null,
        advisory_mode: cc.advisoryMode ?? null,
        advisory_implementation_desc: cc.advisoryImplementationDesc ?? null,
        advisory_full_desc: cc.advisoryFullDesc ?? null,
        advisory_services: cc.advisoryServices ?? [],
      }
    : null;
  const recover = !q.data && snapRow;
  const standard = snap ? null : initialStandardPatch(q.data);
  const apply = (patch: ConditionsPatch, prompt: string) => {
    if (unavailable || publishing || saving || !window.confirm(prompt)) return;
    void save(q.data, patch);
  };
  const reset = (keys: StandardKey[]) => {
    const patch = Object.assign({}, ...keys.map((k) => resetToStandardPatch(q.data, k)));
    apply(
      patch,
      "Restaurar no rascunho? " +
        keys.map((k) => STANDARD_LABELS[k] + " → " + formatStandardValue(k, patch[k])).join(" · "),
    );
  };
  const publishConditions = async () => {
    if (!review || !details.isSuccess || unavailable || saving || publishingRef.current) return;
    publishingRef.current = true;
    setPublishing(true);
    try {
      const res = await publishReviewedConditions(review, details.data);
      toast.success(`Versão ${res.version} publicada`, {
        description: res.replayed
          ? "Publicação já registrada."
          : res.requiresConfirmation
            ? "A nova versão aguarda confirmação."
            : "Aceite comercial anterior preservado.",
      });
      setReview(null);
    } catch (e) {
      const message = (e as Error)?.message ?? "";
      if (e instanceof CommercialConflict) {
        setReview(null);
        toast.error("Os dados comerciais mudaram. Confira o histórico e revise a versão atual.");
      } else {
        toast.error(
          message.includes("nenhuma alteração")
            ? "Nada mudou desde a última versão."
            : message.includes("sem permissão")
              ? "Você não tem permissão para publicar."
              : "Não foi possível confirmar a publicação. Verifique o histórico antes de tentar novamente.",
        );
      }
    } finally {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["commercial-proposals", implementationId] }),
        qc.invalidateQueries({
          queryKey: ["implementation-contract-conditions", implementationId],
        }),
        qc.invalidateQueries({ queryKey: ["implementations"] }),
      ]);
      publishingRef.current = false;
      setPublishing(false);
    }
  };
  const c = q.data ?? snapRow;
  const implTotal = preview.fee;
  const beforeReview = review?.published?.snapshot?.contractConditions;
  const priorConditions = beforeReview ? snapshotConditionsToRow(beforeReview) : null;
  const cleaningFee =
    c?.turnover_cleaning_fee != null ? formatBRL(Number(c.turnover_cleaning_fee)) : null;
  const initialOpt = c?.initial_cleaning_option as InitialCleaningOption | null | undefined;
  const initial = initialOpt
    ? initialOpt === "other"
      ? c?.initial_cleaning_other || "Outra condição"
      : INITIAL_CLEANING_LABELS[initialOpt]
    : null;

  const payer = c?.turnover_cleaning_payer as TurnoverPayer | null | undefined;
  const linen = LINEN_CHOICES.find((o) => o.value === c?.linen_mode)?.label ?? null;

  const exc = standardExceptions(q.data);
  const paidMap = ((q.data as { paid_items?: PaidMap } | null)?.paid_items ?? {}) as PaidMap;
  const initialFee =
    c?.initial_cleaning_fee != null ? formatBRL(Number(c.initial_cleaning_fee)) : null;
  const items = preview.source?.items ?? [];
  const values: Row[] = [
    {
      label: "Taxa de administração",
      value: formatPercent(c?.administration_fee),
      quick: "administration_fee",
      exception: exc.filter((k) => k === "administration_fee"),
    },
    {
      label: "Vigência",
      value: c?.duration_months ? `${Number(c.duration_months) * 30} dias` : null,
      quick: "duration_months",
      exception: exc.filter((k) => k === "duration_months"),
    },
    {
      label: "Limpeza das hospedagens",
      value: cleaningFee,
      detail: payer ? (payer === "guest" ? "Paga pelo hóspede" : "Paga pelo proprietário") : null,
      quick: "turnover_cleaning_fee",
      paid: paidMap["turnover_cleaning_fee"]?.paid,
      exception: exc.filter(
        (k) => k === "turnover_cleaning_fee" || k === "turnover_cleaning_payer",
      ),
    },
    {
      label: "Preparação inicial",
      value: [initial, initialFee].filter(Boolean).join(" · ") || null,
      quick: "initial_cleaning_fee",
      paid: paidMap["initial_cleaning_fee"]?.paid,
      exception: exc.filter((k) => k === "initial_cleaning_option"),
    },
    {
      label: "Valor de implantação",
      value: implTotal != null ? formatBRL(Number(implTotal)) : null,
      quick: "implementation",
      paid: paidMap["implementation"]?.paid,
    },
    {
      label: "Itens da implantação",
      value: items.length ? `${items.length} ${items.length === 1 ? "item" : "itens"}` : null,
      detail:
        items
          .map(
            (i) =>
              `${i.description} · ${resolvePricing(i) === "fixed" ? formatBRL(i.total) : PRICING_LABELS[resolvePricing(i)]}`,
          )
          .join(" · ") || null,
      open: "services",
    },
  ];
  const services: Row[] = [
    { label: "Enxoval", value: linen, detail: c?.linen_notes, open: "decisions" },
    {
      label: "Escopo da assessoria",
      value:
        c?.advisory_mode === "implementation_only"
          ? "Apenas implantação"
          : c?.advisory_mode === "full"
            ? "Assessoria completa"
            : null,
      open: "decisions",
    },
    {
      label: "Objeto e responsabilidades",
      value: preview.partnershipObject ? "Definido" : null,
      detail: preview.partnershipObject,
      open: "terms",
    },
  ];

  const stepIcon = { owner: UserRound, doc: FileText, home: House, list: ListChecks } as Record<
    string,
    typeof FileText
  >;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-4">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold sm:text-[1.75rem]" style={display}>
              Condições comerciais
            </h2>
            <p className="text-sm sm:text-base" style={muted}>
              Rascunho interno.{" "}
              {snap ? `Versão publicada v${snap.version}.` : "Nenhuma versão publicada."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!unavailable && (
              <ContractDocumentDialog implementationId={implementationId} conditions={q.data} />
            )}
            <AuthorizationLetterDialog implementationId={implementationId} />
            <button
              type="button"
              onClick={onHistory}
              className="flex h-10 flex-1 items-center justify-between gap-2 rounded-lg border bg-white px-3 text-sm sm:flex-none"
              style={{ ...border, ...navy }}
            >
              Histórico <ChevronDown className="ml-3 size-4" />
            </button>
          </div>
        </div>
        <div className="order-2 flex min-w-0 flex-col gap-4 lg:order-none">
          {unavailable ? (
            retry
          ) : (
            <fieldset className="flex min-w-0 flex-col gap-4" disabled={saving || publishing}>
              {recover ? (
                <Button
                  variant="outline"
                  className="self-start"
                  onClick={() => apply(recover, "Copiar as condições publicadas para o rascunho?")}
                >
                  Recuperar condições da versão {snap?.version}
                </Button>
              ) : (
                standard && (
                  <Button
                    variant="outline"
                    className="h-auto max-w-full self-start whitespace-normal"
                    onClick={() =>
                      apply(
                        standard,
                        "Aplicar o padrão ao rascunho? " +
                          STANDARD_KEYS.filter((k) => k in standard)
                            .map(
                              (k) =>
                                STANDARD_LABELS[k] + " → " + formatStandardValue(k, standard[k]),
                            )
                            .join(" · "),
                      )
                    }
                  >
                    {conditionsComplete(q.data)
                      ? "Guardar referência do padrão"
                      : "Preencher campos vazios com o padrão"}
                  </Button>
                )
              )}
              <Block icon={<Banknote className="size-4" />} title="Valores e vigência">
                {values.map((r) => (
                  <ValueLine
                    key={r.label}
                    row={r}
                    onReset={reset}
                    onEdit={() => {
                      if (r.open) setPop(r.open);
                      else if (recover)
                        toast.info("Recupere as condições publicadas antes de editar.");
                      else if (r.quick) setQuick(r.quick);
                    }}
                  />
                ))}
              </Block>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  className="h-11"
                  disabled={!!preview.issue || q.isFetching || versions.isFetching}
                  onClick={() => setReview({ ...preview, commandId: crypto.randomUUID() })}
                >
                  Revisar publicação
                </Button>
                <span className="text-xs" style={muted}>
                  {preview.issue || "Confira o rascunho antes de publicar."}
                </span>
              </div>
              <details className="group rounded-xl border bg-white" style={border}>
                <summary
                  className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium"
                  style={display}
                >
                  Preparação e serviços{" "}
                  <span className="text-xs font-normal" style={muted}>
                    Enxoval, assessoria e itens
                  </span>
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="flex flex-col gap-4 p-3 pt-0">
                  <Block icon={<Settings2 className="size-4" />} title="Detalhes">
                    {services.map((r) => (
                      <ValueLine
                        key={r.label}
                        row={r}
                        onEdit={() => {
                          if (recover && r.open === "decisions")
                            toast.info("Recupere as condições publicadas antes de editar.");
                          else if (r.open) setPop(r.open);
                        }}
                      />
                    ))}
                  </Block>
                </div>
              </details>
            </fieldset>
          )}
          {extras}
        </div>
        {quick && (
          <QuickEditDialog
            closeGuard={proposalCloseRef}
            blocked={unavailable}
            implementationId={implementationId}
            field={quick}
            row={q.data}
            onClose={() => setQuick(null)}
            onNewVersion={() => {
              setQuick(null);
              setPop("services");
            }}
          />
        )}
        <Dialog
          open={pop != null}
          onOpenChange={(o) => {
            if (!o && (proposalCloseRef.current?.() ?? true)) setPop(null);
          }}
        >
          <DialogContent
            className={`flex max-h-[90dvh] flex-col overflow-y-auto ${pop === "services" ? "max-w-5xl" : "max-w-3xl"}`}
          >
            <DialogHeader>
              <DialogTitle>{pop ? POP_TITLE[pop][0] : ""}</DialogTitle>
              <DialogDescription>{pop ? POP_TITLE[pop][1] : ""}</DialogDescription>
            </DialogHeader>
            {pop === "decisions" && (
              <ImplementationDecisionsPanel
                implementationId={implementationId}
                closeGuard={proposalCloseRef}
              />
            )}
            {(pop === "services" || pop === "terms") && (
              <ProposalTab
                implementationId={implementationId}
                only={pop}
                closeGuard={proposalCloseRef}
              />
            )}
          </DialogContent>
        </Dialog>
        {review && review.source && (
          <Dialog
            open
            onOpenChange={(o) => {
              if (!o && !publishingRef.current) setReview(null);
            }}
          >
            <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto break-words">
              <DialogHeader>
                <DialogTitle>Publicar versão {review.version}?</DialogTitle>
                <DialogDescription>
                  Confira as condições e os itens desta versão antes de publicar.
                </DialogDescription>
              </DialogHeader>
              <div className="overflow-hidden rounded-lg border text-sm" style={border}>
                <div
                  className="grid grid-cols-[1fr_1fr_1fr] gap-2 border-b px-3 py-2 text-xs font-medium"
                  style={{ ...border, ...muted, backgroundColor: "var(--ficha-subtle)" }}
                >
                  <span>Item</span>
                  <span>Antes</span>
                  <span>Depois</span>
                </div>
                {STANDARD_KEYS.map((k) => {
                  const before = priorConditions ? formatStandardValue(k, priorConditions[k]) : "—";
                  const after = formatStandardValue(k, review.conditions?.[k]);
                  const changed = before !== after;
                  return (
                    <div
                      key={k}
                      className="grid grid-cols-[1fr_1fr_1fr] gap-2 border-b px-3 py-2 last:border-b-0"
                      style={border}
                    >
                      <span style={muted}>{STANDARD_LABELS[k]}</span>
                      <span style={muted}>{before}</span>
                      <span className={changed ? "font-semibold" : ""} style={navy}>
                        {after}
                      </span>
                    </div>
                  );
                })}
                <div className="grid grid-cols-3 gap-2 border-t px-3 py-2" style={border}>
                  <span style={muted}>Valor inicial</span>
                  <span style={muted}>
                    {beforeReview?.initialCleaningFee == null
                      ? "—"
                      : formatBRL(beforeReview.initialCleaningFee)}
                  </span>
                  <span>
                    {review.conditions?.initial_cleaning_fee == null
                      ? TBD
                      : formatBRL(review.conditions.initial_cleaning_fee)}
                  </span>
                </div>
              </div>
              <div className="min-w-0 space-y-2 text-sm" style={navy}>
                <p className="font-semibold">Implantação · {formatBRL(review.fee)}</p>
                <ul className="list-inside list-disc">
                  {review.source.items.map((item, i) => (
                    <li key={i}>
                      {item.description} ·{" "}
                      {resolvePricing(item) === "fixed"
                        ? formatBRL(item.total)
                        : PRICING_LABELS[resolvePricing(item)]}
                      {item.paid && " · Pago"}
                      {item.details && <p style={muted}>{item.details}</p>}
                      {item.scope?.length ? <p style={muted}>{item.scope.join(" · ")}</p> : null}
                    </li>
                  ))}
                </ul>
                <p>
                  <strong>Objeto</strong> · {review.partnershipObject || "Não informado"}
                </p>
                <p>
                  <strong>Responsabilidades</strong> ·{" "}
                  {review.source.draftResponsibilities.join(" · ") || "Nenhuma informada"}
                </p>
                <p>
                  <strong>Participantes do aceite</strong> ·{" "}
                  {review.source.requiredSignatories.map((s) => s.label).join(" · ") ||
                    "Nenhum informado"}
                </p>
              </div>
              {details.isPending ? (
                <p role="status">Carregando detalhes da publicação…</p>
              ) : details.isError ? (
                <p role="alert">
                  Não foi possível conferir todos os dados.
                  <Button variant="outline" onClick={() => void details.refetch()}>
                    Tentar novamente
                  </Button>
                </p>
              ) : (
                <PublicationSummary conditions={review.conditions} details={details.data} />
              )}
              <p
                className="rounded-lg px-3 py-2 text-sm"
                style={{ backgroundColor: "var(--ficha-subtle)", ...navy }}
              >
                A publicação inclui o rascunho completo. A confirmação no portal pode ser necessária
                mesmo se o aceite comercial anterior for preservado.
              </p>
              {unavailable && retry}
              <DialogFooter>
                <Button variant="outline" disabled={publishing} onClick={() => setReview(null)}>
                  Voltar
                </Button>
                <Button
                  disabled={publishing || unavailable || !details.isSuccess}
                  onClick={() => void publishConditions()}
                >
                  {publishing ? "Publicando…" : "Publicar versão"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
      <aside className="lg:pt-0">
        <section className="rounded-xl border bg-white px-4 py-3 sm:px-5" style={border}>
          <div className="flex items-center gap-3 border-b pb-3 pt-1" style={border}>
            <span
              className="grid size-9 place-items-center rounded-full"
              style={{ backgroundColor: "var(--ficha-icon-bg)", color: "var(--ficha-icon-fg)" }}
            >
              <ListChecks className="size-4" />
            </span>
            <h3 className="text-lg font-semibold" style={display}>
              Próximos passos
            </h3>
          </div>
          {nextSteps.length === 0 ? (
            <p className="border-b py-4 text-sm" style={{ ...border, ...muted }}>
              Nenhuma pendência no momento.
            </p>
          ) : (
            nextSteps.map((p) => {
              const Icon = stepIcon[p.icon] ?? FileText;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onGoSection(p.section)}
                  className="flex min-h-[4.5rem] w-full items-center gap-3 border-b py-3 text-left"
                  style={border}
                >
                  <span
                    className="grid size-9 shrink-0 place-items-center rounded-full"
                    style={{ backgroundColor: "var(--ficha-subtle)", ...navy }}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold" style={navy}>
                        {p.title}
                      </span>
                      {p.chip ? (
                        <span
                          className="rounded-full px-2.5 py-0.5 text-xs"
                          style={{
                            backgroundColor: "var(--ficha-pending-bg)",
                            color: "var(--ficha-pending-fg)",
                          }}
                        >
                          {p.chip}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-xs" style={muted}>
                      {p.detail}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0" style={navy} />
                </button>
              );
            })
          )}
          <button
            type="button"
            onClick={onHistory}
            className="flex min-h-12 w-full items-center gap-3 text-left text-sm"
            style={navy}
          >
            <History className="size-4" />{" "}
            <span className="underline underline-offset-2">Ver histórico de alterações</span>
          </button>
          <Link
            to="/portal/previa/$id"
            params={{ id: implementationId }}
            target="_blank"
            className="flex min-h-10 items-center gap-3 text-sm"
            style={muted}
          >
            <ExternalLink className="size-4" />{" "}
            <span className="underline underline-offset-2">Ver como proprietário</span>
          </Link>
        </section>
      </aside>
    </div>
  );
}
