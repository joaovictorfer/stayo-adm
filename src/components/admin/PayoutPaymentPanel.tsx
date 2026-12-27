import { localISODate } from "@/lib/local-date";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { toast } from "sonner";
import {
  Copy,
  FileCheck,
  FileDown,
  QrCode,
  Upload,
  Wallet,
  CalendarDays,
  ArrowUpRight,
  ArrowRight,
  ClipboardPaste,
  Lock,
} from "lucide-react";
import {
  preparePayoutPayment,
  finalizePayoutPayment,
  listPayoutReceipts,
} from "@/lib/api/core-client";
import type { PayoutPaymentRequest } from "@/types/core";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/api/supabase-client";
import { ownerReportEmail } from "@/lib/owner-report-email";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatMoneyText, parseMoneyText } from "@/lib/money-input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const money = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ACCEPTED = ["application/pdf", "image/jpeg", "image/png"];
type Stage = "pix" | "receipt";

type PaymentPanelProps = {
  ownerId?: string | null;
  propertyName?: string;
  implementationId: string;
  competence: string;
  balance: number;
  complete: boolean;
  pendingCount: number;
  generating: boolean;
  onDownload: () => Promise<boolean>;
  onSaved: () => void;
};

export function PayoutPaymentPanel(props: PaymentPanelProps) {
  const { complete, pendingCount, implementationId, competence, ownerId, balance } = props;
  if (!complete || pendingCount > 0) {
    return (
      <p
        role="status"
        className="payout-payment-panel flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Lock size={15} className="shrink-0" />
        Fechamento bloqueado até a conferência.
      </p>
    );
  }
  // Um Pix ou PDF preparado para outro saldo ou titular nunca acompanha a seleção.
  return (
    <PaymentActions key={[implementationId, competence, ownerId, balance].join(":")} {...props} />
  );
}

function PaymentActions({
  implementationId,
  competence,
  balance,
  generating,
  onDownload,
  onSaved,
  ownerId,
  propertyName,
}: PaymentPanelProps) {
  const prepare = useServerFn(preparePayoutPayment),
    finalize = useServerFn(finalizePayoutPayment),
    read = useServerFn(listPayoutReceipts);
  const qc = useQueryClient();
  const receipts = useQuery({
    queryKey: ["payout-receipts", implementationId, competence],
    queryFn: () => read({ data: { implementationId, competence } }),
  });
  const receiptsReady =
    receipts.isSuccess && receipts.fetchStatus === "idle" && Array.isArray(receipts.data);
  const hasReceipt = receiptsReady && receipts.data.length > 0;
  const [payment, setPayment] = useState<{
    request: PayoutPaymentRequest;
    code: string;
    identification: { txid: string; description: string };
  } | null>(null);
  const [stage, setStage] = useState<Stage>("pix");
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(localISODate());
  const [confirmed, setConfirmed] = useState(false);
  const [reportDone, setReportDone] = useState(false);
  const owner = useQuery({
    queryKey: ["owner-contact", ownerId, implementationId],
    enabled: hasReceipt && !!ownerId,
    queryFn: async () => {
      const c = getSupabaseBrowserClient();
      if (!c || !ownerId) return null;
      const { data } = await c
        .from("owner_records")
        .select("name, email")
        .eq("id", ownerId)
        .maybeSingle();
      if (data?.email?.trim()) return data;
      // Sem e-mail na ficha do proprietário: usa o informado no cadastro do link (titular primeiro).
      const [people, profile] = await Promise.all([
        c
          .from("owner_onboarding_people")
          .select("email")
          .eq("implementation_id", implementationId)
          .not("email", "is", null)
          .order("position")
          .limit(1),
        c
          .from("owner_onboarding_profiles")
          .select("email")
          .eq("implementation_id", implementationId)
          .maybeSingle(),
      ]);
      return {
        name: data?.name ?? "",
        email: people.data?.[0]?.email?.trim() || profile.data?.email?.trim() || null,
      };
    },
  });
  const email = ownerReportEmail({
    ownerName: owner.data?.name ?? "",
    propertyName: propertyName ?? "",
    competence,
  });
  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado.`);
    } catch {
      toast.error("Não foi possível copiar.");
    }
  };
  const canPrepare = receiptsReady && !hasReceipt && balance > 0 && reportDone && !generating;

  useEffect(() => {
    if (!payment || !canPrepare) {
      setQr("");
      return;
    }
    let active = true;
    QRCode.toDataURL(payment.code, { width: 256, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => toast.error("Não foi possível desenhar o QR Code."));
    return () => {
      active = false;
    };
  }, [payment, canPrepare]);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const accept = (f: File | undefined | null) => {
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) {
      toast.error("Use um PDF, JPG ou PNG.");
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      toast.error("O comprovante passa de 10 MB.");
      return;
    }
    const named =
      f.name && f.name !== "image.png"
        ? f
        : new File(
            [f],
            `comprovante-${localISODate()}.${f.type === "application/pdf" ? "pdf" : f.type === "image/png" ? "png" : "jpg"}`,
            { type: f.type },
          );
    setFile(named);
    toast.success("Comprovante anexado.");
  };
  // Ctrl+V com um print ou arquivo copiado anexa o comprovante.
  useEffect(() => {
    if (!canPrepare || !payment || stage !== "receipt") return;
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? [])[0];
      if (!f) return;
      e.preventDefault();
      accept(f);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [payment, stage, canPrepare]);

  const open = async () => {
    if (!canPrepare || busy) return;
    setBusy(true);
    try {
      const result = await prepare({ data: { implementationId, competence } });
      if (
        result.request.implementation_id !== implementationId ||
        result.request.competence !== competence ||
        Number(result.request.amount_cents) !== balance
      ) {
        setReportDone(false);
        onSaved();
        toast.error("O fechamento mudou. Confira o saldo e gere o relatório novamente.");
        return;
      }
      setPayment(result);
      setStage("pix");
      setAmount(formatMoneyText(Number(result.request.amount_cents)));
      setFile(null);
      setConfirmed(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível preparar o Pix.");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!canPrepare || busy || !payment || !file || !confirmed) return;
    setBusy(true);
    const form = new FormData();
    form.set("requestId", payment.request.id);
    form.set("amount", String(parseMoneyText(amount) ?? 0));
    form.set("paidOn", paidOn);
    form.set("confirmed", "true");
    form.set("file", file);
    try {
      await finalize({ data: form });
      setPayment(null);
      setReportDone(false);
      setFile(null);
      toast.success("Repasse registrado com comprovante.");
      await qc.invalidateQueries({ queryKey: ["payout-receipts", implementationId, competence] });
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível finalizar o repasse.");
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    if (!receiptsReady || busy || generating) return;
    setReportDone(false);
    try {
      if ((await onDownload()) === true) setReportDone(true);
    } catch {
      toast.error("Não foi possível gerar o relatório. Tente novamente.");
    }
  };

  if (receipts.isError || (receipts.isSuccess && !Array.isArray(receipts.data))) {
    return (
      <div className="payout-payment-panel flex flex-wrap items-center gap-2">
        <p role="alert" className="text-sm text-destructive">
          Não foi possível conferir os comprovantes.
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={receipts.isFetching}
          onClick={() => void receipts.refetch()}
        >
          Tentar novamente
        </Button>
      </div>
    );
  }
  if (!receiptsReady) {
    return (
      <p role="status" className="payout-payment-panel text-sm text-muted-foreground">
        Conferindo comprovantes…
      </p>
    );
  }

  const needsPayment = !hasReceipt && balance > 0;
  return (
    <div className="payout-payment-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Fechamento do mês</h3>
          <p className="mt-1 text-xs text-muted-foreground" role="status">
            {hasReceipt
              ? balance > 0
                ? "Há um comprovante e saldo em aberto. Confira o repasse."
                : "Repasse registrado com comprovante."
              : balance <= 0
                ? "Sem saldo a repassar."
                : reportDone
                  ? "Confira o PDF antes de gerar o Pix."
                  : "Gere o relatório para conferir o repasse."}
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <Button
            variant={needsPayment && reportDone ? "outline" : "default"}
            className={`h-11 grow sm:grow-0 ${needsPayment && reportDone ? "" : "payout-primary"}`}
            disabled={generating || busy}
            onClick={() => void download()}
          >
            <FileDown size={17} />
            {generating
              ? "Gerando…"
              : reportDone
                ? "Baixar novamente"
                : balance <= 0
                  ? "Baixar relatório final"
                  : "Gerar relatório"}
          </Button>
          {needsPayment && reportDone && (
            <Button
              className="payout-primary h-11 grow sm:grow-0"
              disabled={!canPrepare || busy}
              onClick={open}
            >
              <QrCode size={17} />
              {busy ? "Preparando…" : "Gerar Pix"}
            </Button>
          )}
        </div>
      </div>
      {hasReceipt && (
        <div className="mt-3 grid min-w-0 gap-2">
          {receipts.data.map((receipt) => (
            <a
              key={receipt.id}
              href={receipt.url}
              target="_blank"
              rel="noreferrer"
              className="admin-inline-link min-w-0 [overflow-wrap:anywhere]"
            >
              <FileCheck size={16} />
              {receipt.name}
            </a>
          ))}
          {balance <= 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Texto para o e-mail</summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {owner.data?.email && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void copy(owner.data!.email!, "E-mail")}
                  >
                    <Copy size={16} />
                    Copiar e-mail
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copy(email.subject, "Título")}
                >
                  <Copy size={16} />
                  Copiar título
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!owner.data?.name}
                  onClick={() => void copy(email.body, "Texto")}
                >
                  <Copy size={16} />
                  Copiar texto
                </Button>
              </div>
            </details>
          )}
        </div>
      )}

      <Dialog
        open={canPrepare && !!payment}
        onOpenChange={(o) => {
          if (!o && !busy) setPayment(null);
        }}
      >
        <DialogContent className="payout-pix-dialog">
          <DialogHeader className="payout-pix-header">
            <span className="payout-pix-heading-icon">
              {stage === "pix" ? <QrCode size={23} /> : <Upload size={23} />}
            </span>
            <div className="min-w-0">
              <DialogTitle className="payout-pix-title">
                {stage === "pix" ? "Pagamento por Pix" : "Anexar comprovante"}
              </DialogTitle>
              <DialogDescription className="payout-pix-recipient">
                {payment?.request.snapshot.recipient.name}
              </DialogDescription>
            </div>
          </DialogHeader>
          {canPrepare && payment && (
            <div
              className="payout-pix-body animate-in fade-in-0 slide-in-from-bottom-2 duration-300"
              key={stage}
            >
              {stage === "pix" && (
                <>
                  <div className="payout-pix-summary">
                    <div className="payout-pix-qr">
                      {qr ? (
                        <img src={qr} width={200} height={200} alt="QR Code Pix do repasse" />
                      ) : (
                        <div className="size-48 animate-pulse bg-muted" />
                      )}
                    </div>
                    <div className="payout-pix-details">
                      <span className="payout-pix-period">
                        <CalendarDays size={13} />
                        {new Date(`${competence}-01T12:00:00`).toLocaleDateString("pt-BR", {
                          month: "long",
                          year: "numeric",
                        })}
                      </span>
                      <p className="payout-pix-amount-label">
                        Saldo a repassar <ArrowUpRight size={16} />
                      </p>
                      <p className="payout-pix-amount">
                        {money(Number(payment.request.amount_cents))}
                      </p>
                      <div className="payout-pix-key">
                        <span>Chave Pix</span>
                        <p>{payment.request.snapshot.recipient.pixKey}</p>
                      </div>
                      <Button
                        variant="outline"
                        className="payout-pix-copy"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(payment.code);
                            toast.success("Código Pix copiado.");
                          } catch {
                            toast.error("Não foi possível copiar.");
                          }
                        }}
                      >
                        <Copy size={16} />
                        Copiar código Pix
                      </Button>
                    </div>
                  </div>
                  <div className="px-6 py-3 text-xs text-muted-foreground">
                    <p className="break-all">
                      <span className="font-semibold text-foreground">Identificador Pix: </span>
                      {payment.identification.txid}
                    </p>
                    <p className="mt-1 break-words">{payment.identification.description}</p>
                  </div>
                  <div className="payout-pix-finalize">
                    <Button className="payout-pix-submit" onClick={() => setStage("receipt")}>
                      Já paguei, anexar comprovante
                      <ArrowRight size={18} />
                    </Button>
                  </div>
                </>
              )}
              {stage === "receipt" && (
                <div className="payout-pix-finalize">
                  <Input
                    ref={fileInput}
                    className="sr-only"
                    tabIndex={-1}
                    aria-label="Arquivo do comprovante"
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => accept(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      accept(e.dataTransfer.files?.[0]);
                    }}
                    className={`grid w-full place-items-center gap-1.5 rounded-xl border-2 border-dashed px-5 py-4 text-center transition-all duration-200 ${dragging ? "scale-[1.01] border-[color:var(--payout-cobalt)] bg-[color:var(--payout-sky)]" : file ? "border-[color:var(--payout-success)] bg-muted" : "border-border bg-muted hover:border-[color:var(--payout-cobalt)] hover:bg-[color:var(--payout-sky)]"}`}
                  >
                    {preview ? (
                      <img
                        src={preview}
                        alt="Prévia do comprovante"
                        className="max-h-28 rounded-md object-contain shadow-sm"
                      />
                    ) : (
                      <span className="grid size-12 place-items-center rounded-full bg-background text-[color:var(--payout-cobalt)]">
                        {file ? <FileCheck size={24} /> : <ClipboardPaste size={24} />}
                      </span>
                    )}
                    <strong className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      {file ? file.name : "Cole o comprovante com Ctrl+V"}
                    </strong>
                    <span className="text-xs text-muted-foreground">
                      {file
                        ? `${(file.size / 1024 / 1024).toFixed(2)} MB · clique para trocar`
                        : "ou arraste aqui, ou clique para escolher · PDF, JPG ou PNG até 10 MB"}
                    </span>
                  </button>
                  <div className="payout-pix-fields">
                    <label className="grid gap-2 text-sm font-medium">
                      Valor pago
                      <MoneyInput value={amount} onValueChange={setAmount} />
                    </label>
                    <label className="grid gap-2 text-sm font-medium">
                      Data do pagamento
                      <Input
                        type="date"
                        max={localISODate()}
                        value={paidOn}
                        onChange={(e) => setPaidOn(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="payout-pix-confirmation">
                    <Checkbox
                      checked={confirmed}
                      onCheckedChange={(v) => setConfirmed(v === true)}
                    />
                    <span>Confirmo que o pagamento foi realizado ao titular acima.</span>
                  </label>
                  <div className="mt-5 grid gap-3 border-t pt-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
                    <Button
                      variant="outline"
                      className="h-[46px] rounded-[10px] px-5"
                      disabled={busy}
                      onClick={() => setStage("pix")}
                    >
                      Voltar ao Pix
                    </Button>
                    <Button
                      className="payout-pix-submit !mt-0"
                      disabled={
                        busy ||
                        !confirmed ||
                        !file ||
                        (parseMoneyText(amount) ?? 0) <= 0 ||
                        (parseMoneyText(amount) ?? 0) > Number(payment.request.amount_cents) ||
                        !paidOn
                      }
                      onClick={save}
                    >
                      <Wallet size={18} />
                      {busy ? "Salvando…" : "Concluir repasse"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
