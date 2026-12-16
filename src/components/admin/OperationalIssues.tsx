import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isSupabaseConfigured } from "@/lib/api/supabase-client";

type Source = {
  isError: boolean;
  isFetching: boolean;
  isPaused: boolean;
  data: unknown;
  refetch: () => Promise<unknown>;
};

/** Mantém as demais fontes e os dados da última consulta visíveis na tela. */
export function OperationalIssues({ sources }: { sources: Record<string, Source | null> }) {
  const failed = Object.entries(sources).filter(
    (entry): entry is [string, Source] => !!entry[1] && (entry[1].isError || entry[1].isPaused),
  );
  if (!failed.length) return null;
  const cached = failed.some(([, query]) => query.data !== undefined);
  const disconnected = !isSupabaseConfigured();
  const offline = failed.some(([, query]) => query.isPaused);
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm"
    >
      <AlertTriangle className="size-4 shrink-0 text-[var(--admin-warning)]" aria-hidden />
      <span className="min-w-0 flex-1 basis-48">
        {disconnected ? "Admin desconectado." : offline ? "Sem conexão." : "Falha na consulta."}{" "}
        {failed.map(([label]) => label).join(" · ")}
        {cached && " Os dados anteriores podem estar desatualizados."}
      </span>
      <Button
        variant="link"
        size="sm"
        disabled={failed.some(([, query]) => query.isFetching)}
        onClick={() => failed.forEach(([, query]) => void query.refetch())}
      >
        Tentar novamente
      </Button>
    </div>
  );
}
