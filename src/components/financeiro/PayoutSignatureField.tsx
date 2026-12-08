import { useRef, useState } from "react";
import { FileImage, PenLine, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { readPayoutSignature, type PayoutSignature } from "@/lib/pdf/payout-signature";

export function PayoutSignatureField({ signature, onChange }: { signature: PayoutSignature | null; onChange: (value: PayoutSignature | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const select = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try { onChange(await readPayoutSignature(file)); toast.success("Imagem da assinatura preparada para os próximos PDFs."); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível ler a assinatura."); }
    finally { setReading(false); if (input.current) input.current.value = ""; }
  };
  return <section className="rounded-md border bg-card p-4" aria-labelledby="payout-signature-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="payout-signature-title" className="flex items-center gap-2 text-sm font-semibold"><PenLine className="size-4 text-primary" /> Assinatura do responsável</h2>
        <p className="mt-1 text-xs text-muted-foreground">João Victor Fernandes Dantas · Responsável pela administração · Stayo Gramado</p></div>
      <div className="flex gap-2">
        <input ref={input} className="sr-only" tabIndex={-1} type="file" accept="image/png,image/jpeg" aria-label="Imagem da assinatura" onChange={e => void select(e.target.files?.[0])} />
        <Button type="button" variant="outline" disabled={reading} onClick={() => input.current?.click()}><Upload />{reading ? "Lendo…" : signature ? "Trocar imagem" : "Enviar imagem"}</Button>
        {signature && <Button type="button" variant="ghost" size="icon" aria-label="Remover assinatura" onClick={() => onChange(null)}><Trash2 /></Button>}
      </div>
    </div>
    {signature ? <div className="mt-4 flex items-center gap-4 rounded-md border bg-background p-3">
      <img src={signature.dataUrl} alt="Prévia da assinatura manuscrita enviada" className="h-16 max-w-56 object-contain" />
      <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"><FileImage className="size-4 shrink-0" /><span className="truncate">{signature.name}</span></p>
    </div> : <p role="status" className="mt-3 rounded-md bg-muted p-3 text-xs text-muted-foreground">Assinatura não configurada. Os PDFs saem como “não assinado”, sem desenhar ou inventar uma assinatura.</p>}
    <p className="mt-3 text-xs text-muted-foreground">A imagem fica apenas nesta sessão e entra uma única vez no encerramento do PDF baixado.</p>
  </section>;
}
