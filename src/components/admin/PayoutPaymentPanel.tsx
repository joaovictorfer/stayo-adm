import { localISODate } from "@/lib/local-date";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { toast } from "sonner";
import {
  Check,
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
  ShieldCheck,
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
type Stage = "pix" | "receipt" | "done";

/** Fechamento guiado: conferência → relatório → Pix → comprovante → arquivo final. Só avança com tudo validado. */
export function PayoutPaymentPanel({
  implementationId,
  competence,
  balance,
  complete,
  pendingCount,
  generating,
  onDownload,
  onSaved,
  ownerId,
  propertyName,
}: {
  ownerId?: string | null;
  propertyName?: string;
  implementationId: string;
  competence: string;
  balance: number;
  complete: boolean;
  pendingCount: number;
  generating: boolean;
  onDownload: () => Promise<void> | void;
  onSaved: () => void;
}) {
  const prepare = useServerFn(preparePayoutPayment),
    finalize = useServerFn(finalizePayoutPayment),
    read = useServerFn(listPayoutReceipts);
  const qc = useQueryClient();
  const receipts = useQuery({
    queryKey: ["payout-receipts", implementationId, competence],
    queryFn: () => read({ data: { implementationId, competence } }),
  });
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
    enabled: !!ownerId,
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
    ownerName: owner.data?.name ?? payment?.request.snapshot.recipient.name ?? "",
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
  const hasReceipt = (receipts.data?.length ?? 0) > 0;
  const nothingToPay = complete && balance <= 0;

  useEffect(() => {
    if (!payment) {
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
  }, [payment]);
  useEffect(() => {
    setPayment(null);
    setReportDone(false);
  }, [implementationId, competence]);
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
    if (!payment || stage !== "receipt") return;
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? [])[0];
      if (!f) return;
      e.preventDefault();
      accept(f);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [payment, stage]);

  const open = async () => {
    setBusy(true);
    try {
      const result = await prepare({ data: { implementationId, competence } });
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
    if (!payment || !file || !confirmed) return;
    setBusy(true);
    const form = new FormData();
    form.set("requestId", payment.request.id);
    form.set("amount", String(parseMoneyText(amount) ?? 0));
    form.set("paidOn", paidOn);
    form.set("confirmed", "true");
    form.set("file", file);
    try {
      await finalize({ data: form });
      toast.success("Repasse registrado com comprovante.");
      await qc.invalidateQueries({ queryKey: ["payout-receipts", implementationId, competence] });
      onSaved();
      setStage("done");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível finalizar o repasse.");
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    await onDownload();
    setReportDone(true);
  };

  const paid = hasReceipt || nothingToPay;
  const steps = [
    {
      key: "check",
      title: "Conferência",
      text: complete ? "Tudo validado" : `${pendingCount || "Há"} pendência(s) para resolver acima`,
      done: complete,
      active: !complete,
    },
    {
      key: "report",
      title: "Relatório",
      text: reportDone ? "Relatório baixado" : "Confira o PDF antes de pagar",
      done: complete && (reportDone || paid),
      active: complete && !reportDone && !paid,
    },
    {
      key: "pay",
      title: "Pagamento Pix",
      text: nothingToPay ? "Nada a repassar" : hasReceipt ? "Pago" : "Gerar QR Code e pagar",
      done: paid,
      active: complete && reportDone && !paid,
    },
    {
      key: "file",
      title: "Arquivo final",
      text: "Relatório com comprovante",
      done: false,
      active: complete && paid,
    },
  ];

  return (
    <div className="payout-payment-panel">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold">Fechamento do mês</h3>
        {complete ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[color:var(--payout-success)]">
            <ShieldCheck size={14} />
            Validado
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
            <Lock size={14} />
            Bloqueado até resolver pendências
          </span>
        )}
      </div>
      <ol className="grid gap-2 sm:grid-cols-4">
        {steps.map((st, i) => (
          <li
            key={st.key}
            data-active={st.active}
            data-done={st.done}
            className="flex items-start gap-3 rounded-lg border p-3 transition-all duration-300 data-[active=true]:border-[color:var(--payout-cobalt)] data-[active=true]:bg-[color:var(--payout-sky)] data-[active=true]:shadow-sm data-[done=true]:border-[color:var(--payout-success)]/40"
          >
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors ${st.done ? "bg-[color:var(--payout-success)] text-white" : st.active ? "bg-[color:var(--payout-cobalt)] text-white" : "bg-muted text-muted-foreground"}`}
            >
              {st.done ? <Check size={14} /> : i + 1}
            </span>
            <span className="min-w-0">
              <strong className="block text-sm">{st.title}</strong>
              <span className="block text-xs text-muted-foreground">{st.text}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap gap-2">
        {!complete && (
          <p className="text-sm text-muted-foreground">
            Resolva os registros listados no balancete. Só é possível fechar com tudo validado.
          </p>
        )}
        {complete && !paid && (
          <>
            <Button
              variant={reportDone ? "outline" : "default"}
              className={reportDone ? "" : "payout-primary"}
              disabled={generating}
              onClick={() => void download()}
            >
              <FileDown size={17} />
              {generating
                ? "Gerando…"
                : reportDone
                  ? "Baixar relatório de novo"
                  : "1. Gerar relatório"}
            </Button>
            <Button
              className="payout-primary"
              disabled={!reportDone || busy || receipts.isError}
              onClick={open}
              title={reportDone ? undefined : "Gere e confira o relatório primeiro"}
            >
              <QrCode size={17} />
              {busy ? "Preparando…" : "2. Fazer pagamento Pix"}
            </Button>
          </>
        )}
        {complete && paid && (
          <Button className="payout-primary" disabled={generating} onClick={() => void download()}>
            <FileDown size={17} />
            {generating
              ? "Gerando…"
              : hasReceipt
                ? "Baixar relatório final com comprovante"
                : "Baixar relatório final"}
          </Button>
        )}
      </div>
      {receipts.isError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Acesso financeiro restrito ou comprovantes indisponíveis.
        </p>
      )}
      {hasReceipt && (
        <div className="mt-3 grid gap-2">
          {receipts.data!.map((receipt) => (
            <a
              key={receipt.id}
              href={receipt.url}
              target="_blank"
              rel="noreferrer"
              className="admin-inline-link"
            >
              <FileCheck size={16} />
              {receipt.name}
            </a>
          ))}
        </div>
      )}

      <Dialog
        open={!!payment}
        onOpenChange={(o) => {
          if (!o && !busy) setPayment(null);
        }}
      >
        <DialogContent className="payout-pix-dialog">
          <DialogHeader className="payout-pix-header">
            <span className="payout-pix-heading-icon">
              {stage === "pix" ? (
                <QrCode size={23} />
              ) : stage === "receipt" ? (
                <Upload size={23} />
              ) : (
                <Check size={23} />
              )}
            </span>
            <div className="min-w-0">
              <DialogTitle className="payout-pix-title">
                {stage === "pix"
                  ? "Pagamento por Pix"
                  : stage === "receipt"
                    ? "Anexar comprovante"
                    : "Repasse concluído"}
              </DialogTitle>
              <DialogDescription className="payout-pix-recipient">
                {payment?.request.snapshot.recipient.name}
              </DialogDescription>
            </div>
          </DialogHeader>
          {payment && (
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
                    <strong className="text-sm">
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
                  <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-t pt-5">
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
              {stage === "done" && (
                <div className="payout-pix-finalize grid justify-items-center gap-3 text-center">
                  <span className="grid size-16 place-items-center rounded-full bg-[color:var(--payout-success)] text-white animate-in zoom-in-50 duration-500">
                    <Check size={32} />
                  </span>
                  <p className="text-sm">
                    Repasse de <b>{money(parseMoneyText(amount) ?? 0)}</b> registrado com
                    comprovante.
                  </p>
                  <Button
                    className="payout-pix-submit"
                    disabled={generating}
                    onClick={() => void download()}
                  >
                    <FileDown size={18} />
                    {generating ? "Gerando…" : "Baixar relatório final com comprovante"}
                  </Button>
                  <div className="mt-2 grid w-full gap-2 border-t pt-4">
                    <p className="text-xs text-muted-foreground">
                      Enviar por e-mail
                      {owner.data?.email ? (
                        <>
                          {" "}
                          para{" "}
                          <button
                            type="button"
                            className="font-semibold text-foreground underline-offset-2 hover:underline"
                            onClick={() => void copy(owner.data!.email!, "E-mail")}
                          >
                            {owner.data.email}
                          </button>
                        </>
                      ) : (
                        " · proprietário sem e-mail cadastrado"
                      )}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="outline" onClick={() => void copy(email.subject, "Título")}>
                        <Copy size={16} />
                        Copiar título
                      </Button>
                      <Button variant="outline" onClick={() => void copy(email.body, "Texto")}>
                        <Copy size={16} />
                        Copiar texto
                      </Button>
                    </div>
                  </div>
                  <Button variant="ghost" onClick={() => setPayment(null)}>
                    Fechar
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
