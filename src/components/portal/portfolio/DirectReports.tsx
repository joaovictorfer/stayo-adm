import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Download, FileText, LockKeyhole, X } from "lucide-react";
import { PortalEmptyState } from "@/components/portal/PortalExperience";
import {
  formatBrazilianDocument,
  isValidCpf,
  normalizeDocument,
} from "@/lib/owner-form-validation";
import { monthTitle } from "./calendar";

type Report = { ref: string; propertyRef: string; label: string; competence: string };

export type DirectAccess = {
  code: string;
  reviewing: boolean;
  calendarOnly?: boolean;
  reports: Report[];
  download: (ref: string, cpf: string, signal: AbortSignal) => Promise<Blob>;
};

export function DirectReports({ access, property }: { access: DirectAccess; property: string }) {
  const [selected, select] = useState("");
  const [finished, setFinished] = useState(false);
  const close = useCallback((success: boolean) => {
    select("");
    setFinished(success);
  }, []);
  const reports = access.reports
    .filter((r) => !property || r.propertyRef === property)
    .sort((a, b) => b.competence.localeCompare(a.competence) || a.label.localeCompare(b.label));
  const active = reports.find((report) => report.ref === selected);
  if (!reports.length)
    return (
      <PortalEmptyState
        icon={<FileText />}
        title="Nenhum relatório publicado"
        description={
          property
            ? "Os relatórios deste imóvel aparecerão aqui assim que forem liberados pela Stayo."
            : "Você poderá baixar seus relatórios aqui assim que forem publicados pela Stayo."
        }
      />
    );
  return (
    <>
      {finished && (
        <p className="op-direct-notice" role="status">
          Download iniciado. Confira os arquivos do seu dispositivo.
        </p>
      )}
      <ul className="op-card op-reports" aria-label="Relatórios publicados">
        {reports.map((report) => (
          <li key={report.ref} className="op-row">
            <div>
              <h2>
                <time dateTime={report.competence}>{monthTitle(report.competence + "-01")}</time>
              </h2>
              <p>{report.label}</p>
            </div>
            <button
              type="button"
              className="op-action op-download"
              aria-haspopup="dialog"
              onClick={() => {
                setFinished(false);
                select(report.ref);
              }}
            >
              <Download size={17} aria-hidden /> Baixar PDF
            </button>
          </li>
        ))}
      </ul>
      {active && (
        <DownloadDialog key={active.ref} report={active} download={access.download} close={close} />
      )}
    </>
  );
}

function DownloadDialog({
  report,
  download,
  close,
}: {
  report: Report;
  download: DirectAccess["download"];
  close: (success: boolean) => void;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // O CPF existe apenas no campo durante a digitação e no envio desta solicitação.
  // Não guardar em estado de consulta, URL, sessão ou preferências do navegador.
  useLayoutEffect(() => {
    const dialog = sheet.current!;
    const field = input.current!;
    const clear = () => {
      request.current?.abort();
      field.value = "";
      dialog.close();
    };
    const leave = () => {
      clear();
      close(false);
    };
    const hide = () => {
      if (document.hidden) leave();
    };
    dialog.showModal();
    field.focus();
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hide);
      clear();
    };
  }, [close]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const field = input.current;
    if (!field || request.current || document.hidden || !isValidCpf(field.value)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setValid(false);
    setError("");
    try {
      const result = download(report.ref, normalizeDocument(field.value), controller.signal);
      field.value = "";
      const pdf = await result;
      if (controller.signal.aborted || document.hidden || !sheet.current?.open) return;
      if (!pdf.size || pdf.type.split(";")[0] !== "application/pdf") throw new Error("invalid");
      const anchor = document.createElement("a");
      const url = URL.createObjectURL(pdf);
      try {
        anchor.href = url;
        anchor.download = "Stayo-" + report.competence + ".pdf";
        document.body.appendChild(anchor);
        anchor.click();
      } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      close(true);
    } catch (reason) {
      field.value = "";
      if (controller.signal.aborted) return;
      request.current = null;
      setBusy(false);
      setError(
        reason instanceof Error && reason.message === "limit"
          ? "Muitas tentativas. Aguarde alguns minutos antes de tentar novamente."
          : "Não foi possível baixar o relatório. Confira o CPF e tente novamente.",
      );
    }
  }

  return (
    <dialog
      className="op-sheet op-download-sheet"
      ref={sheet}
      aria-labelledby="op-report-title"
      aria-describedby="op-report-description"
      onCancel={(event) => {
        event.preventDefault();
        close(false);
      }}
    >
      <div className="op-row">
        <h2 id="op-report-title">Baixar relatório</h2>
        <button type="button" className="op-icon" aria-label="Fechar" onClick={() => close(false)}>
          <X size={18} aria-hidden />
        </button>
      </div>
      <p id="op-report-description">
        {report.label} · {monthTitle(report.competence + "-01")}
      </p>
      <form method="dialog" onSubmit={submit} autoComplete="off">
        <label htmlFor="op-cpf">CPF do proprietário</label>
        <input
          id="op-cpf"
          ref={input}
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={14}
          placeholder="000.000.000-00"
          required
          disabled={busy}
          onChange={({ currentTarget }) => {
            const value = normalizeDocument(currentTarget.value).slice(0, 11);
            currentTarget.value = formatBrazilianDocument(value);
            const ok = isValidCpf(value);
            setValid(ok);
            setError(value.length === 11 && !ok ? "Confira os dígitos do CPF." : "");
          }}
        />
        {error && <p role="alert">{error}</p>}
        <button className="op-action op-download" type="submit" disabled={busy || !valid}>
          <LockKeyhole size={17} aria-hidden /> {busy ? "Conferindo…" : "Confirmar e baixar"}
        </button>
      </form>
    </dialog>
  );
}
