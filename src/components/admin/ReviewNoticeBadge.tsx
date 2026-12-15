import { REVIEW_MESSAGE } from "@/lib/c1-review";

export function ReviewNotice({ compact = false }: { compact?: boolean }) {
  const detail =
    "Dados em conferência. Alterações, sincronização, repasses e emissão de relatórios estão suspensos para este imóvel.";
  return compact ? (
    <span
      title={detail}
      className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900"
    >
      {REVIEW_MESSAGE}
    </span>
  ) : (
    <div
      role="status"
      className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
    >
      <strong>{REVIEW_MESSAGE}</strong> · {detail}
    </div>
  );
}
