import { useNavigate } from "@tanstack/react-router";
import { ExternalLink, LoaderCircle, UserRoundPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/lib/auth/session";
import { ownerPortalUrl } from "@/lib/owner-portal-code";
import { manageAssignments } from "@/lib/portal-direct/assignment.functions";

type Props = { implementationId: string; expectedPropertyId: string | null };

export function PropertyPortalShortcut(props: Props) {
  const { profile, session, status } = useAuthSession();
  if (
    status !== "authenticated" ||
    !profile?.active ||
    profile.id !== session?.user.id ||
    !["admin", "super_admin"].includes(profile.role)
  )
    return null;
  return (
    <PropertyAction
      key={[profile.id, props.implementationId, props.expectedPropertyId].join("/")}
      {...props}
    />
  );
}

function PropertyAction({ implementationId, expectedPropertyId }: Props) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const current = useRef<symbol | null>(null);
  useEffect(
    () => () => {
      current.current = null;
    },
    [],
  );
  async function open() {
    if (current.current || !expectedPropertyId) return;
    const id = Symbol();
    current.current = id;
    setBusy(true);
    let tab: Window | null = null;
    try {
      // Reservar a aba no gesto do usuário. Nunca incluir a credencial no roteador do Admin.
      tab = window.open("about:blank", "_blank");
      if (tab) {
        tab.opener = null;
        tab.document.title = "Portal do proprietário";
        tab.document.body.textContent = "Conferindo acesso ao portal…";
        tab.document.body.style.cssText =
          "display:grid;place-items:center;height:90vh;font:16px system-ui;color:#234d47";
      }
      const result = await manageAssignments({
        data: { action: "property", implementationId, expectedPropertyId },
      });
      if (id !== current.current || tab?.closed) return;
      if (
        result.status === "linked" &&
        /^[a-f0-9]{64}$/.test(result.secret) &&
        Date.parse(result.expiresAt) > Date.now()
      ) {
        const url = ownerPortalUrl(result.code, window.location.origin) + "#" + result.secret;
        if (tab) tab.location.replace(url);
        else window.location.assign(url);
        tab = null;
      } else if (result.status === "pending") {
        tab?.close();
        toast.info("Escolha o proprietário para liberar o calendário deste imóvel.");
        await navigate({ to: "/proprietarios/portal", search: { vincular: result.ref } });
      } else if (result.status === "blocked" || result.status === "conflict") {
        toast.warning("Vínculo em revisão. Confira a ficha e a autorização do calendário.");
      } else if (result.status === "denied") {
        toast.error("Sem permissão para abrir este portal.");
      } else throw Error();
    } catch {
      if (id === current.current)
        toast.error("Não foi possível conferir o portal. Tente novamente.");
    } finally {
      tab?.close();
      if (id === current.current) {
        current.current = null;
        setBusy(false);
      }
    }
  }

  if (!expectedPropertyId)
    return (
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          toast.info("Vincule esta ficha ao imóvel do Guia para acessar o portal.");
          void navigate({
            to: "/implantacao/$id",
            params: { id: implementationId },
            search: { secao: "imovel" },
            hash: "vincular-imovel",
          });
        }}
      >
        <UserRoundPlus aria-hidden /> Conferir vínculo
      </Button>
    );

  return (
    <Button
      type="button"
      disabled={busy}
      onClick={() => void open()}
      className="rounded-lg bg-[#234d47] text-white hover:bg-[#183f3a]"
    >
      {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : <ExternalLink aria-hidden />}
      {busy ? "Conferindo…" : "Abrir portal"}
    </Button>
  );
}
