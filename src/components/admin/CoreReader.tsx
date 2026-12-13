import { Link } from "@tanstack/react-router";
import { Unplug } from "lucide-react";
import type { ReactNode } from "react";
import { AdminEmptyState, AdminPageHeader } from "./AdminPrimitives";
import { canAccessModule } from "@/config/navigation";
import { coreSource } from "@/lib/api/queries";
import { useAuthSession } from "@/lib/auth/session";

const sections = {
  guests: {
    title: "Hóspedes",
    description:
      "O cadastro geral de hóspedes ainda não está conectado ao APP. Para conferir ocupação e web check-in, abra uma reserva vinculada.",
    to: "/reservas",
    label: "Ver reservas",
    module: "reservations",
  },
  serviceProviders: {
    title: "Prestadores",
    description:
      "O cadastro de prestadores ainda não está conectado. A equipe das rotinas é gerenciada na área de Operação.",
    to: "/operacao/equipe",
    label: "Ver equipe",
    module: "operations-team",
  },
  contracts: {
    title: "Contratos",
    description:
      "Acompanhar assinaturas ainda não está disponível aqui. Para conferir condições e preparar uma minuta, abra a ficha de um apartamento.",
    to: "/implantacao",
    label: "Ver apartamentos",
    module: "implementation-list",
  },
  payouts: {
    title: "Repasses",
    description:
      "Os totais desta visão geral ainda não estão conectados. Consulte o relatório de repasse por imóvel e período.",
    to: "/financeiro/repasses",
    label: "Abrir relatório de repasse",
    module: "financial-payout-report",
  },
  serviceInvoices: {
    title: "Faturas de serviço",
    description:
      "A lista de faturas ainda não está conectada. O controle de cobranças fica disponível em sua própria área.",
    to: "/financeiro/cobrancas",
    label: "Ver cobranças",
    module: "financial-charges",
  },
  expenses: {
    title: "Despesas",
    description:
      "A lista geral de despesas ainda não está conectada. Consulte os lançamentos de cada imóvel no relatório de repasse.",
    to: "/financeiro/repasses",
    label: "Abrir relatório de repasse",
    module: "financial-payout-report",
  },
  settlements: {
    title: "Fechamentos",
    description:
      "Os fechamentos de prestadores ainda não estão conectados. Os custos de execução das rotinas são consultados separadamente.",
    to: "/operacao/custos",
    label: "Ver custos das rotinas",
    module: "operations-costs",
  },
} as const;

/** Nunca montar uma lista ou um detalhe simulado como se fosse uma leitura oficial vazia. */
export function CoreReader({
  source,
  children,
  inline = false,
}: {
  source: keyof typeof sections;
  children: ReactNode;
  inline?: boolean;
}) {
  const { profile } = useAuthSession();
  if (coreSource(source) === "cloud") return children;
  const section = sections[source];
  return (
    <div className="space-y-4">
      {!inline && <AdminPageHeader title={section.title} />}
      <div className="admin-panel">
        <AdminEmptyState
          icon={Unplug}
          title={inline ? section.title + " · integração indisponível" : "Integração indisponível"}
          description={section.description}
          action={
            canAccessModule(section.module, profile?.role) && (
              <Link className="admin-inline-link" to={section.to}>
                {section.label}
              </Link>
            )
          }
        />
      </div>
    </div>
  );
}
