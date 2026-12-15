// Financial figures and reservations come exclusively from OwnerWorkspace.
// This component presents actions and administrative milestones only.
import {
  ArrowRight,
  CalendarRange,
  CircleCheckBig,
  ClipboardList,
  House,
  MessageCircle,
  WalletCards,
} from "lucide-react";

import type { OwnerPortalPermissions } from "../../lib/owner-permissions";
import type { OwnerPortalPhase } from "../../lib/owner-portal-lifecycle";
import type { PortalTimelineEvent } from "../../lib/api/owner-portal-data";
import { PortalEmptyState } from "./PortalExperience";

const SUPPORT_WHATSAPP = "https://wa.me/5554991403953";

const dayFmt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });

interface DashboardTask {
  id: string;
  title: string;
}

export interface OwnerDashboardProps {
  phase: OwnerPortalPhase;
  permissions: OwnerPortalPermissions;
  propertyName: string;
  pendingTasks: DashboardTask[];
  timeline: PortalTimelineEvent[];
  goTo: (tab: string) => void;
}

function PriorityActions({
  propertyName,
  permissions,
  phase,
  goTo,
}: Pick<OwnerDashboardProps, "propertyName" | "permissions" | "phase" | "goTo">) {
  const blockMessage = encodeURIComponent(
    `Olá! Quero solicitar um bloqueio / uso próprio do imóvel ${propertyName}.`,
  );
  const actions = [
    {
      key: "bloqueio",
      icon: House,
      label: "Solicitar bloqueio ou uso próprio",
      href: `${SUPPORT_WHATSAPP}?text=${blockMessage}`,
    },
    ...(phase === "operation"
      ? [
          {
            key: "calendario",
            icon: CalendarRange,
            label: "Consultar calendário",
            tab: "calendar",
          },
        ]
      : []),
    ...(permissions.canViewFinance && phase === "operation"
      ? [
          {
            key: "demonstrativos",
            icon: WalletCards,
            label: "Ver demonstrativos",
            tab: "finance",
          },
        ]
      : []),
    {
      key: "suporte",
      icon: MessageCircle,
      label: "Falar com a equipe Stayo",
      href: SUPPORT_WHATSAPP,
    },
  ];

  return (
    <section aria-label="Ações rápidas">
      <p className="portal-milestones-eyebrow">Ações rápidas</p>
      <div className="owner-dash-actions">
        {actions.map(({ key, icon: Icon, label, ...target }) =>
          "href" in target ? (
            <a
              key={key}
              href={target.href}
              target="_blank"
              rel="noopener noreferrer"
              className="owner-dash-action portal-action"
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
              <ArrowRight aria-hidden="true" className="owner-dash-action-arrow" />
            </a>
          ) : (
            <button
              key={key}
              type="button"
              onClick={() => goTo(target.tab!)}
              className="owner-dash-action portal-action"
            >
              <Icon aria-hidden="true" />
              <span>{label}</span>
              <ArrowRight aria-hidden="true" className="owner-dash-action-arrow" />
            </button>
          ),
        )}
      </div>
    </section>
  );
}

function UpcomingMovements({
  pendingTasks,
  timeline,
  goTo,
}: Pick<OwnerDashboardProps, "pendingTasks" | "timeline" | "goTo">) {
  const items: { key: string; icon: typeof CalendarRange; title: string; detail: string }[] = [
    ...pendingTasks.slice(0, 2).map((t) => ({
      key: `task-${t.id}`,
      icon: ClipboardList,
      title: t.title,
      detail: "Pendência com você",
    })),
    ...timeline.slice(0, 2).map((e) => ({
      key: `tl-${e.id}`,
      icon: CircleCheckBig,
      title: e.title,
      detail: dayFmt.format(new Date(e.date)),
    })),
  ].slice(0, 4);

  return (
    <section aria-label="Próximas movimentações">
      <p className="portal-milestones-eyebrow">Próximas movimentações</p>
      {items.length === 0 ? (
        <PortalEmptyState
          positive
          icon={<CircleCheckBig />}
          title="Sem pendências exibidas"
          description="As tarefas e atualizações da implantação aparecerão aqui."
        />
      ) : (
        <ul className="owner-dash-next">
          {items.map(({ key, icon: Icon, title, detail }) => (
            <li key={key}>
              <Icon aria-hidden="true" />
              <div>
                <strong>{title}</strong>
                <span>{detail}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pendingTasks.length > 0 && (
        <button type="button" className="owner-dash-link" onClick={() => goTo("visao-geral")}>
          Ver pendências <ArrowRight aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

export function OwnerDashboard(props: OwnerDashboardProps) {
  return (
    <div className="owner-dash">
      <PriorityActions
        propertyName={props.propertyName}
        permissions={props.permissions}
        phase={props.phase}
        goTo={props.goTo}
      />
      <UpcomingMovements
        pendingTasks={props.pendingTasks}
        timeline={props.timeline}
        goTo={props.goTo}
      />
    </div>
  );
}
