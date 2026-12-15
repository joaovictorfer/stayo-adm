import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { LockKeyhole } from "lucide-react";
import { readOwnerWorkspace } from "@/lib/api/core-client";
import {
  PortalShell,
  PortalSkeleton,
  PortalEmptyState,
} from "@/components/portal/PortalExperience";
export const Route = createFileRoute("/portal/imovel/$token")({
  head: () => ({
    meta: [
      { title: "Seu imóvel e repasses — Portal STAYO" },
      {
        name: "description",
        content: "Acompanhamento privado de reservas, balancetes e histórico do seu imóvel.",
      },
      { property: "og:title", content: "Seu imóvel e repasses — Portal STAYO" },
      {
        property: "og:description",
        content: "Acompanhe seu imóvel com acesso dedicado e informações publicadas pela STAYO.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: Page,
});
function Page() {
  const { token } = Route.useParams();
  const read = useServerFn(readOwnerWorkspace);
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["owner-workspace-access", token],
    queryFn: () => read({ data: { token, linkVersion: 12 } }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  if (q.isFetching)
    return (
      <PortalShell showBrand={false} framed={false}>
        <PortalSkeleton />
      </PortalShell>
    );
  return (
    <PortalShell showBrand={false} framed={false} footer="Portal do Proprietário · STAYO Gramado">
      {q.isPending ? (
        <PortalSkeleton />
      ) : q.isError ? (
        <PortalEmptyState
          icon={<LockKeyhole />}
          title="Não conseguimos conferir este acesso"
          description="Os dados do imóvel continuam protegidos."
          action={{ label: "Tentar novamente", onClick: () => void q.refetch() }}
        />
      ) : q.data?.authenticationRequired !== true ? (
        <PortalEmptyState
          icon={<LockKeyhole />}
          title="Acesso indisponível"
          description="Confira a validade do link e a autorização da sua conta com a equipe STAYO."
        />
      ) : (
        <PortalEmptyState
          icon={<LockKeyhole />}
          title="Entre para consultar seu demonstrativo"
          description="Use a conta vinculada ao imóvel. Se você ainda não tem acesso, fale com a equipe STAYO."
          action={{
            label: "Acessar minha conta",
            onClick: () => void navigate({ to: "/portal/inicio" }),
          }}
        />
      )}
    </PortalShell>
  );
}
