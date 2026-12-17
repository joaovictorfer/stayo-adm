import { useQuery } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Link2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ownerPortalCode, ownerPortalUrl } from "@/lib/owner-portal-code";
import type { OwnerRecord } from "@/types/admin";

export function OwnerPortalAddress({
  owner,
}: {
  owner: Pick<OwnerRecord, "id" | "lifecycleStatus">;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const code = useQuery({
    queryKey: ["owner-portal-code", owner.id],
    queryFn: () => ownerPortalCode(owner.id),
    staleTime: Infinity,
    retry: false,
    enabled: typeof window !== "undefined",
  });

  if (code.isPending) return <p role="status">Preparando o endereço do portal…</p>;
  if (code.isError)
    return (
      <div role="alert" className="admin-panel flex flex-wrap items-center gap-3 p-4 text-sm">
        Não foi possível gerar o endereço deste cadastro.
        <Button variant="outline" onClick={() => void code.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  const url = ownerPortalUrl(code.data, window.location.origin);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link do portal copiado.");
    } catch {
      field.current?.focus();
      field.current?.select();
      toast.info("Selecione e copie o link do campo.");
    }
  }

  return (
    <section className="admin-panel min-w-0 p-4" aria-label="Endereço do portal">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--admin-primary)]">
          <Link2 size={18} aria-hidden /> Portal do proprietário
        </div>
        <span className="text-sm text-[var(--admin-muted)]">
          Código de cadastro{" "}
          <strong className="font-mono tracking-wide text-[var(--admin-text)]">{code.data}</strong>
        </span>
      </div>
      {owner.lifecycleStatus === "inativo" ? (
        <p className="mt-2 text-sm text-[var(--admin-muted)]">
          Cadastro arquivado. A entrada por este endereço está bloqueada.
        </p>
      ) : (
        <>
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
            <Input
              ref={field}
              aria-label="Link do portal"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 basis-full bg-[var(--admin-surface-subtle)] text-sm sm:flex-1"
            />
            <Button className="flex-1 sm:flex-none" type="button" onClick={() => void copy()}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />} Copiar link
            </Button>
            <Button variant="outline" asChild>
              <a href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden /> Abrir
              </a>
            </Button>
          </div>
          <p className="mt-2 text-xs leading-5 text-[var(--admin-muted)]">
            Um endereço para todos os imóveis. Os dados privados exigem uma conta vinculada.
          </p>
        </>
      )}
    </section>
  );
}
