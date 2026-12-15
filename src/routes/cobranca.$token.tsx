import { createFileRoute } from "@tanstack/react-router";
import { StayoLogo } from "@/components/brand/StayoLogo";

export const Route = createFileRoute("/cobranca/$token")({
  head: () => ({
    meta: [
      { title: "Cobrança — STAYO Gramado" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});

// Evita reutilização de documentos em cache e consultas periódicas por token.
function Page() {
  return (
    <main className="charge-workspace min-h-screen bg-background py-6 px-3">
      <div className="charge-preview-wrap">
        <div className="charge-unavailable" role="status">
          <StayoLogo className="w-28 mx-auto" />
          <h1 className="text-xl mt-6">Link indisponível</h1>
          <p>A consulta e o pagamento por link estão temporariamente suspensos.</p>
        </div>
      </div>
    </main>
  );
}
