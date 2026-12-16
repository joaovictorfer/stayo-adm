import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useBlocker } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FileText,
  Loader2,
  Users,
  Building2,
  SlidersHorizontal,
  PenLine,
  CheckCircle2,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { MoneyCentsInput, MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import type { ContractImplementationTerms } from "@/lib/contract-implementation-fee";
import { useContractProposal } from "./useContractProposal";
import { ContractReview } from "./ContractReview";
import { implementationQuery, ownerOnboardingSubmissionQuery } from "@/lib/api/queries";
import { exportStandardContract } from "@/lib/contract-document.functions";
import {
  buildQualification,
  contractFieldsSchema,
  initialContractParties,
  initialContractWitnesses,
  type ContractParty,
  type PreparedContractFields,
} from "@/lib/contract-preparation";
import { prepareContractPrint } from "@/lib/contract-print";
import { formatBrazilianDocument } from "@/lib/owner-form-validation";

const contractSections = [
  { id: "parties", label: "Contratantes", icon: Users },
  { id: "property", label: "Imóvel", icon: Building2 },
  { id: "terms", label: "Condições", icon: SlidersHorizontal },
  { id: "signatures", label: "Assinaturas", icon: PenLine },
] as const;
type ContractSection = (typeof contractSections)[number]["id"];

type ContractEditorFields = Omit<PreparedContractFields, "implementationFee"> & {
  implementationFee: string;
};

export function ContractDocumentDialog({
  implementationId,
  conditions,
  reviewedTerms,
  controlledOpen,
  onControlledOpenChange,
}: {
  implementationId: string;
  conditions: Record<string, unknown> | null;
  reviewedTerms?: ContractImplementationTerms | null;
  controlledOpen?: boolean;
  onControlledOpenChange?: (open: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = (value: boolean) => {
    setLocalOpen(value);
    onControlledOpenChange?.(value);
  };
  const [activeSection, setActiveSection] = useState<ContractSection>("parties");
  const project = useQuery({ ...implementationQuery(implementationId), enabled: open });
  const owner = useQuery({
    ...ownerOnboardingSubmissionQuery(implementationId),
    enabled: open,
    refetchInterval: false,
  });
  const [fields, setFields] = useState<ContractEditorFields | null>(null);
  const [reference, setReference] = useState<ContractImplementationTerms | null>(null);
  const proposals = useContractProposal(implementationId, open && !reviewedTerms && !fields);
  const terms =
    reviewedTerms ?? (proposals.isFetching || proposals.isError ? null : proposals.data);
  const [busy, setBusy] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  useBlocker({
    disabled: !open || (!dirty && !busy),
    shouldBlockFn: () => busy || !window.confirm("Descartar as alterações não salvas da minuta?"),
    enableBeforeUnload: true,
  });
  const [confirmClose, setConfirmClose] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [file, setFile] = useState<{ blob: Blob; filename: string } | null>(null);
  const revision = useRef(0);
  const printDocument = useRef<Awaited<ReturnType<typeof prepareContractPrint>> | null>(null);
  useEffect(
    () => () => {
      printDocument.current?.dispose();
    },
    [],
  );
  useEffect(() => {
    if (!open) {
      printDocument.current?.dispose();
      printDocument.current = null;
      setFields(null);
      setFile(null);
      setReviewing(false);
      setDirty(false);
    }
  }, [open]);
  const generate = useServerFn(exportStandardContract);
  const initialize = useCallback(() => {
    const p = project.data;
    const o = owner.data;
    if (!p || !o || !terms) return;
    setReference(terms);
    setActiveSection("parties");
    setPrepareError(null);
    const people = initialContractParties(o);
    const propertyAddress = [p.address, p.city, p.postalCode && `CEP ${p.postalCode}`]
      .filter(Boolean)
      .join(" – ");
    setFields({
      parties: people,
      qualification: buildQualification(people),
      propertyDescription:
        [
          `Apartamento nº ${p.unit ?? ""}`,
          p.tower && `Torre ${p.tower}`,
          p.condominiumName && `localizado no ${p.condominiumName}`,
          propertyAddress && `situado na ${propertyAddress}`,
        ]
          .filter(Boolean)
          .join(", ") + ".",
      pixKey: o.pixKey,
      signatureNames: people.map((person) => person.fullName.toUpperCase()).join(" / "),
      signatureCity: "Canela/RS",
      signatureDate: new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
      administrationFee: Number(conditions?.["administration_fee"] ?? 20),
      durationMonths: Number(conditions?.["duration_months"] ?? 12),
      maintenanceLimit: Number(conditions?.["maintenance_limit"] ?? 300),
      noticePeriodDays: Number(conditions?.["notice_period_days"] ?? 30),
      ownerUseNoticeDays: Number(conditions?.["owner_use_notice_days"] ?? 3),
      exclusivity: conditions?.["exclusivity"] !== false,
      implementationFee: terms.fee == null ? "" : formatMoneyText(Math.round(terms.fee * 100)),
      payoutMode: conditions?.["payout_mode"] === "day10_report" ? "day10_report" : "platform_auto",
      summaryTexts: {
        payout: String(conditions?.["payout_rule"] ?? "").trim() || undefined,
        ownerUse: String(conditions?.["owner_use_notes"] ?? "").trim() || undefined,
        marketing: String(conditions?.["marketing_rule"] ?? "").trim() || undefined,
        periodicShutdown: String(conditions?.["periodic_shutdown_rule"] ?? "").trim() || undefined,
      },
      ...initialContractWitnesses(),
    });
    setFile(null);
    setDirty(false);
    setReviewing(false);
  }, [project.data, owner.data, conditions, terms]);
  const change = <K extends keyof ContractEditorFields>(key: K, value: ContractEditorFields[K]) => {
    if (busy) return;
    printDocument.current?.dispose();
    printDocument.current = null;
    revision.current++;
    setDirty(true);
    setFields((f) => (f ? { ...f, [key]: value } : f));
    setFile(null);
  };
  const feeCents = fields ? parseMoneyText(fields.implementationFee) : null;
  const fee = feeCents == null ? null : feeCents / 100;
  const validation = fields
    ? contractFieldsSchema.safeParse({ ...fields, implementationFee: fee })
    : null;
  const source = reference && (
    <p className="text-xs text-muted-foreground">
      {reference.source}
      {fee !== null && fee !== reference.fee && " · Valor ajustado nesta minuta"}
    </p>
  );
  const issues = validation && !validation.success ? validation.error.issues : [];
  const fieldError = (path: string) =>
    issues.find((issue) => issue.path.join(".") === path)?.message;
  const startControls =
    project.isError || owner.isError || (!reviewedTerms && proposals.isError) ? (
      <div role="alert">
        Não foi possível carregar os dados do contrato.
        <Button
          variant="link"
          onClick={() => {
            if (project.isError) void project.refetch();
            if (owner.isError) void owner.refetch();
            if (!reviewedTerms && proposals.isError) void proposals.refetch();
          }}
        >
          Tentar novamente
        </Button>
      </div>
    ) : project.isPending || owner.isPending || !terms ? (
      <p>Carregando dados do contrato…</p>
    ) : !owner.data ? (
      <p role="alert">Complete o cadastro do proprietário antes de gerar o contrato.</p>
    ) : (
      <Button onClick={initialize}>Conferir dados do cadastro</Button>
    );
  const feeSection = fields && (
    <div className="space-y-1">
      <Label htmlFor="contract-implementationFee">Implantação (item 15)</Label>
      <MoneyInput
        id="contract-implementationFee"
        placeholder="A definir"
        value={fields.implementationFee}
        onValueChange={(value) => {
          if (value !== fields.implementationFee) change("implementationFee", value);
        }}
        aria-invalid={!!fieldError("implementationFee")}
        aria-describedby="contract-implementationFee-help"
      />
      <div id="contract-implementationFee-help">
        {fieldError("implementationFee") && (
          <p className="text-xs text-destructive">
            Informe o valor da implantação ou digite 0,00 para confirmar a isenção.
          </p>
        )}
        {source}
      </div>
    </div>
  );
  const changeParty = (index: number, key: keyof ContractParty, value: string) => {
    if (!fields || busy) return;
    printDocument.current?.dispose();
    printDocument.current = null;
    if (key === "document") value = formatBrazilianDocument(value);
    const parties = fields.parties.map((p, i) => (i === index ? { ...p, [key]: value } : p));
    revision.current++;
    setDirty(true);
    setFields({
      ...fields,
      parties,
      qualification: buildQualification(parties),
      signatureNames: parties.map((p) => p.fullName.trim().toUpperCase()).join(" / "),
    });
    setFile(null);
  };
  const discard = () => {
    revision.current++;
    setFile(null);
    setFields(null);
    setDirty(false);
    setReviewing(false);
    setConfirmClose(false);
    setOpen(false);
  };
  const closeDialog = (value: boolean) => {
    if (value) {
      setOpen(true);
      return;
    }
    if (busy) return;
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    discard();
  };
  const prepare = async () => {
    if (!fields || !validation?.success) return;
    const rev = ++revision.current;
    const snapshot = validation.data;
    setPrepareError(null);
    setBusy(true);
    try {
      const result = await generate({ data: { implementationId, fields: snapshot } });
      if (rev !== revision.current) return;
      const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
      const printable = await prepareContractPrint(blob);
      if (rev !== revision.current) {
        printable.dispose();
        return;
      }
      printDocument.current?.dispose();
      printDocument.current = printable;
      setFile({ blob, filename: result.filename });
    } catch (e) {
      if (rev === revision.current) {
        const message = e instanceof Error ? e.message : "";
        setPrepareError(
          /fetch|network|load failed/i.test(message) || !message
            ? "Não foi possível preparar o contrato. Verifique sua conexão e tente novamente."
            : message,
        );
      }
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (open && reviewedTerms && !fields && !project.isError && !owner.isError) initialize();
  }, [open, reviewedTerms, fields, project.isError, owner.isError, initialize]);
  const download = () => {
    if (!file) return;
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  return (
    <>
      {controlledOpen === undefined && (
        <Button
          variant="outline"
          onClick={() => {
            revision.current++;
            setOpen(true);
            setFields(null);
            setFile(null);
            setDirty(false);
            setReviewing(false);
            setActiveSection("parties");
            setPrepareError(null);
          }}
        >
          <FileText className="size-4" />
          Gerar contrato
        </Button>
      )}
      <Dialog open={open} onOpenChange={closeDialog}>
        <DialogContent className="flex w-[calc(100%-1rem)] max-w-4xl h-[min(760px,92dvh)] max-h-[92dvh] flex-col overflow-hidden rounded-lg p-0">
          <DialogHeader className="shrink-0 border-b border-border bg-primary/5 px-4 py-5 pr-12 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                <FileText className="size-5" />
              </span>
              <div className="min-w-0 text-left">
                <DialogTitle className="text-xl text-primary">Contrato de gestão</DialogTitle>
                <DialogDescription className="mt-1">
                  {project.data?.unit
                    ? `${project.data.condominiumName ?? "Apartamento"} · ${project.data.unit} · `
                    : ""}
                  {file ? "Word e PDF" : reviewing ? "Conferência final" : "Minuta padrão STAYO"}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>
          {fields && !reviewing && (
            <nav
              aria-label="Seções do contrato"
              className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-border bg-muted/30 px-3 py-3 sm:grid-cols-4 sm:px-6"
            >
              {contractSections.map(({ id, label, icon: Icon }, index) => {
                const pending = issues.filter((issue) =>
                  id === "parties"
                    ? issue.path[0] === "parties" || issue.path[0] === "qualification"
                    : id === "property"
                      ? issue.path[0] === "propertyDescription"
                      : id === "signatures"
                        ? /^(signature|witness)/.test(String(issue.path[0]))
                        : !["parties", "qualification", "propertyDescription"].includes(
                            String(issue.path[0]),
                          ) && !/^(signature|witness)/.test(String(issue.path[0])),
                ).length;
                return (
                  <Button
                    key={id}
                    variant={activeSection === id ? "default" : "ghost"}
                    aria-current={activeSection === id ? "step" : undefined}
                    className="h-11 min-w-0 justify-start gap-2 rounded-lg px-3 text-xs shadow-none sm:text-sm"
                    onClick={() => setActiveSection(id)}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="truncate">
                      {index + 1}. {label}
                    </span>
                    {pending > 0 && (
                      <span
                        className={`ml-auto grid size-5 shrink-0 place-items-center rounded-full text-[10px] ${activeSection === id ? "bg-primary-foreground/15 text-primary-foreground" : "bg-destructive/10 text-destructive"}`}
                      >
                        {pending}
                      </span>
                    )}
                  </Button>
                );
              })}
            </nav>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-6">
            {!fields ? (
              <div className="space-y-3">{startControls}</div>
            ) : reviewing && validation?.success ? (
              <div className="space-y-4">
                {source}
                <ContractReview fields={validation.data} />
              </div>
            ) : (
              <fieldset disabled={busy} className="min-w-0 space-y-5">
                <div hidden={activeSection !== "parties"} className="space-y-5">
                  <h3
                    id="contract-section-parties"
                    className="flex scroll-mt-4 items-center gap-2 text-lg font-semibold text-primary"
                  >
                    <Users className="size-5" />
                    Contratantes
                  </h3>
                  {fields.parties.map((person, index) => (
                    <section
                      key={index}
                      className="space-y-4 border-b border-border pb-5 last:border-b-0"
                    >
                      <h4 className="flex items-center gap-3 text-sm font-semibold text-primary">
                        <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-xs text-primary">
                          {index + 1}
                        </span>
                        {index === 0 ? "Titular" : `Contratante ${index + 1}`}
                      </h4>
                      <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                        {(
                          [
                            ["fullName", "Nome completo / Razão social"],
                            [
                              "document",
                              person.personType === "pj" ? "CNPJ" : "CPF do contratante",
                            ],
                            ["email", "E-mail"],
                            ["phone", "Telefone com DDD"],
                            ...(person.personType === "pf"
                              ? [
                                  ["maritalStatus", "Estado civil"],
                                  ["profession", "Profissão"],
                                ]
                              : [["representative", "Representante legal — qualificação"]]),
                            ["address", "Endereço completo"],
                          ] as [keyof ContractParty, string][]
                        ).map(([key, label]) => {
                          const error = fieldError(`parties.${index}.${key}`);
                          const id = `contract-party-${index}-${key}`;
                          return (
                            <div
                              key={key}
                              className={`space-y-1 ${key === "fullName" || key === "address" || key === "representative" ? "sm:col-span-2" : ""}`}
                            >
                              <Label
                                className="text-xs font-medium text-muted-foreground"
                                htmlFor={id}
                              >
                                {label}
                              </Label>
                              <Input
                                className="h-11 rounded-lg bg-muted/20 shadow-none focus-visible:bg-background"
                                id={id}
                                value={person[key]}
                                aria-invalid={!!error}
                                aria-describedby={error ? `${id}-error` : undefined}
                                onChange={(e) => changeParty(index, key, e.target.value)}
                              />
                              {error && (
                                <p id={`${id}-error`} className="text-xs text-destructive">
                                  {error}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                  <details className="border-t border-border pt-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-primary">
                      Qualificação no contrato
                      <ChevronDown className="size-4" />
                    </summary>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                      {fields.qualification}
                    </p>
                  </details>
                </div>
                <div hidden={activeSection !== "property"} className="space-y-5">
                  <h3
                    id="contract-section-property"
                    className="flex scroll-mt-4 items-center gap-2 text-lg font-semibold text-primary"
                  >
                    <Building2 className="size-5" />
                    Imóvel
                  </h3>
                  <div className="space-y-1">
                    <Label htmlFor="contract-propertyDescription">Imóvel objeto</Label>
                    <Textarea
                      className="min-h-32 rounded-lg bg-muted/20 shadow-none text-sm leading-relaxed"
                      id="contract-propertyDescription"
                      aria-invalid={!!fieldError("propertyDescription")}
                      value={fields.propertyDescription}
                      onChange={(e) => change("propertyDescription", e.target.value)}
                      rows={3}
                    />
                    {fieldError("propertyDescription") && (
                      <p className="text-xs text-destructive">
                        {fieldError("propertyDescription")}
                      </p>
                    )}
                  </div>
                </div>
                <div hidden={activeSection !== "terms"} className="space-y-5">
                  <h3
                    id="contract-section-terms"
                    className="flex scroll-mt-4 items-center gap-2 text-lg font-semibold text-primary"
                  >
                    <SlidersHorizontal className="size-5" />
                    Condições comerciais
                  </h3>
                  <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="contract-pixKey">Chave Pix</Label>
                      <Input
                        className="h-11 rounded-lg bg-muted/20 shadow-none focus-visible:bg-background"
                        id="contract-pixKey"
                        aria-invalid={!!fieldError("pixKey")}
                        value={fields.pixKey}
                        onChange={(e) => change("pixKey", e.target.value)}
                      />
                      {fieldError("pixKey") && (
                        <p className="text-xs text-destructive">{fieldError("pixKey")}</p>
                      )}
                    </div>
                    {(
                      [
                        ["administrationFee", "Administração (%)"],
                        ["durationMonths", "Vigência (meses)"],
                        ["maintenanceLimit", "Manutenção emergencial"],
                        ["noticePeriodDays", "Rescisão (dias)"],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="space-y-1">
                        <Label htmlFor={`contract-${key}`}>{label}</Label>
                        {key === "maintenanceLimit" ? (
                          <MoneyCentsInput
                            id={`contract-${key}`}
                            cents={Math.round(fields[key] * 100)}
                            onCentsChange={(cents) => change(key, cents / 100)}
                            aria-invalid={!!fieldError(key)}
                          />
                        ) : (
                          <Input
                            className="h-11 rounded-lg bg-muted/20 shadow-none focus-visible:bg-background"
                            id={`contract-${key}`}
                            type="number"
                            min="0"
                            step={key === "administrationFee" ? "0.01" : "1"}
                            aria-invalid={!!fieldError(key)}
                            value={fields[key]}
                            onChange={(e) => change(key, Number(e.target.value))}
                          />
                        )}
                        {fieldError(key) && (
                          <p className="text-xs text-destructive">{fieldError(key)}</p>
                        )}
                      </div>
                    ))}
                    {feeSection}
                    <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                      Repasse (item 5): automático pela plataforma quando disponível; se não, até o
                      dia 10 do mês seguinte ao check-out, com a chave Pix acima.
                    </p>
                    <div className="flex items-center justify-between gap-3 border-t border-border pt-4 sm:col-span-2">
                      <Label htmlFor="contract-exclusivity">Exclusividade</Label>
                      <Switch
                        id="contract-exclusivity"
                        disabled={busy}
                        checked={fields.exclusivity}
                        onCheckedChange={(value) => change("exclusivity", value)}
                      />
                    </div>
                  </div>
                </div>
                <div hidden={activeSection !== "signatures"} className="space-y-5">
                  <h3
                    id="contract-section-signatures"
                    className="flex scroll-mt-4 items-center gap-2 text-lg font-semibold text-primary"
                  >
                    <PenLine className="size-5" />
                    Assinaturas e testemunhas
                  </h3>
                  <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                    {(
                      [
                        ["signatureNames", "Nome(s) na assinatura"],
                        ["signatureCity", "Local"],
                        ["signatureDate", "Data"],
                      ] as const
                    ).map(([key, label]) => (
                      <div
                        key={key}
                        className={`space-y-1 ${key === "signatureNames" ? "sm:col-span-2" : ""}`}
                      >
                        <Label htmlFor={`contract-${key}`}>{label}</Label>
                        <Input
                          className="h-11 rounded-lg bg-muted/20 shadow-none focus-visible:bg-background"
                          id={`contract-${key}`}
                          readOnly={key === "signatureNames"}
                          aria-invalid={!!fieldError(key)}
                          type={key === "signatureDate" ? "date" : "text"}
                          value={fields[key]}
                          onChange={(e) => change(key, e.target.value)}
                        />
                        {fieldError(key) && (
                          <p className="text-xs text-destructive">{fieldError(key)}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
                    {(
                      [
                        ["witness1Name", "Primeira testemunha"],
                        ["witness1Cpf", "CPF"],
                        ["witness2Name", "Segunda testemunha"],
                        ["witness2Cpf", "CPF da segunda testemunha"],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="space-y-2">
                        <Label
                          htmlFor={`contract-${key}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          {label}
                          {key.startsWith("witness2") && (
                            <span className="text-xs font-normal text-muted-foreground">
                              Opcional
                            </span>
                          )}
                        </Label>
                        <Input
                          className="h-11 rounded-lg bg-muted/20 shadow-none focus-visible:bg-background"
                          id={`contract-${key}`}
                          aria-invalid={!!fieldError(key)}
                          value={fields[key]}
                          onChange={(e) => change(key, e.target.value)}
                        />
                        {fieldError(key) && (
                          <p className="text-xs text-destructive">{fieldError(key)}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </fieldset>
            )}
            {file && (
              <p className="mt-5 text-sm text-muted-foreground">
                Para o PDF, escolha “Salvar como PDF” na janela de impressão.
              </p>
            )}
          </div>
          {prepareError && (
            <p
              role="alert"
              className="shrink-0 border-t border-border px-6 py-3 text-sm text-destructive"
            >
              {prepareError}
            </p>
          )}
          <DialogFooter className="shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-4 py-4 sm:px-6">
            {fields && (
              <p
                role={issues.length ? "alert" : "status"}
                className={`mr-auto flex items-center gap-2 text-xs ${issues.length ? "text-destructive" : "text-primary"}`}
              >
                {issues.length ? (
                  `${issues.length} ${issues.length === 1 ? "dado pendente" : "dados pendentes"}`
                ) : (
                  <>
                    <CheckCircle2 className="size-4" />
                    {file ? "Documento preparado" : "Dados completos"}
                  </>
                )}
              </p>
            )}
            <Button variant="outline" disabled={busy} onClick={() => closeDialog(false)}>
              Fechar
            </Button>
            {reviewing && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setReviewing(false);
                  setPrepareError(null);
                }}
              >
                <ArrowLeft className="size-4" />
                Editar dados
              </Button>
            )}
            {file ? (
              <>
                <Button variant="outline" onClick={() => printDocument.current?.print()}>
                  <Download className="size-4" />
                  Salvar em PDF
                </Button>
                <Button onClick={download}>
                  <Download className="size-4" />
                  Baixar Word
                </Button>
              </>
            ) : (
              fields &&
              (reviewing ? (
                <Button disabled={!validation?.success || busy} onClick={() => void prepare()}>
                  {busy && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />}
                  {busy ? "Preparando…" : "Gerar Word e PDF"}
                </Button>
              ) : (
                <Button disabled={!validation?.success || busy} onClick={() => setReviewing(true)}>
                  Revisar contrato
                  <ArrowRight className="size-4" />
                </Button>
              ))
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-lg rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Descartar alterações do contrato?</AlertDialogTitle>
            <AlertDialogDescription>
              Os dados ajustados nesta conferência não foram salvos. Ao sair, essas alterações serão
              descartadas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuar conferência</AlertDialogCancel>
            <AlertDialogAction onClick={discard}>Descartar e sair</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
