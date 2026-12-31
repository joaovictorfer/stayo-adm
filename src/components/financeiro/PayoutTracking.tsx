import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { readPayoutTracking, setPayoutTracking } from "@/lib/stayo-central/payout-audit.functions";

type Project = {
  id: string;
  core_property_id: string | null;
  status: string;
  operational_status: string | null;
};
export function PayoutTracking({ project }: { project: Project | undefined }) {
  const read = useServerFn(readPayoutTracking);
  const write = useServerFn(setPayoutTracking);
  const [saving, setSaving] = useState(false);
  const track = useQuery({
    queryKey: ["payout", "sync-status"],
    queryFn: () => read(),
    staleTime: 30000,
    refetchInterval: 60000,
    retry: 1,
  });
  if (track.isError)
    return (
      <p className="text-sm" role="status">
        Sincronização automática indisponível.{" "}
        <button className="underline" onClick={() => void track.refetch()}>
          Tentar de novo
        </button>
      </p>
    );
  if (!track.data || track.data.legacyTracking) return null;
  if (!project) {
    const last = track.data.latest;
    const stale = !!last && Date.now() - Date.parse(last.started_at) > 35 * 60000;
    const timing = last
      ? new Date(last.started_at).toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "America/Sao_Paulo",
        })
      : "";
    const status = !last
      ? "Aguardando a primeira sincronização registrada"
      : stale
        ? "Sem atualização recente. Confira o mês."
        : last.status === "running"
          ? "Sincronização em andamento"
          : last.status === "failed"
            ? "Falha na sincronização"
            : last.status === "partial"
              ? "Sincronização parcial · " + last.failed + " falha(s)"
              : "Sincronização concluída";
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {status}
        {timing && !stale ? " · " + timing : ""}
      </p>
    );
  }
  const enrolled = track.data.enrolled.find((e) => e.id === project.id);
  const allowed =
    !!project.core_property_id &&
    !["ativo", "pausado", "nao_convertido", "cancelado"].includes(project.status) &&
    project.operational_status !== "operacao";
  if (!allowed && !enrolled) return null;
  const toggle = async () => {
    const propertyId = enrolled?.core_property_id ?? project.core_property_id;
    if (
      !propertyId ||
      saving ||
      !window.confirm(
        enrolled
          ? "Remover a adesão à rotina? Imóveis ativos ou em operação continuam na sincronização padrão."
          : "Incluir este imóvel na rotina a cada 15 minutos? A importação pode criar tarefas de limpeza. A ficha permanece na etapa atual e o Pix continua bloqueado.",
      )
    )
      return;
    setSaving(true);
    try {
      await write({ data: { implementationId: project.id, propertyId, enabled: !enrolled } });
      toast.success(enrolled ? "Adesão removida." : "Imóvel incluído na rotina.");
    } catch {
      toast.error("Não foi possível confirmar a alteração. Confira o vínculo.");
    } finally {
      await track.refetch();
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>
        {enrolled
          ? ["pausado", "cancelado", "nao_convertido"].includes(project.status)
            ? "Sincronização suspensa"
            : enrolled.core_property_id !== project.core_property_id
              ? "Vínculo da sincronização mudou"
              : "Importação automática habilitada"
          : "Importação manual nesta ficha"}
      </span>
      <Button variant="outline" size="sm" onClick={() => void toggle()} disabled={saving}>
        {enrolled ? "Remover adesão" : "Incluir na rotina"}
      </Button>
    </div>
  );
}
