import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import {
  Book,
  Building,
  Building2,
  Calendar,
  ChartBar,
  ClipboardList,
  Cog,
  DollarSign,
  FileText,
  Files,
  LayoutDashboard,
  List,
  Menu,
  MessageCircle,
  Plug,
  Home,
  Server,
  Settings,
  ShoppingBag,
  SquareCheck,
  Star,
  UserCheck,
  Users,
  Package,
  Truck,
  Wallet,
  ReceiptText,
  Brush,
  CalendarDays,
  Monitor,
  SlidersHorizontal,
  ChevronDown,
  LogOut,
  UserRound,
} from "lucide-react";

import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { StayoLogo } from "@/components/brand/StayoLogo";
import { cn } from "@/lib/utils";
import {
  sidebarGroups,
  sidebarSection,
  activeRoutePath,
  blockedSectionFor,
  moduleForPath,
} from "../../config/navigation";
import { coreSource } from "../../lib/api/queries";
import { ModuleSearch } from "./ModuleSearch";
import { toast } from "sonner";
import { signOut, useAuthSession } from "../../lib/auth/session";

const icons: Record<string, ComponentType<{ size?: number; className?: string }>> = {
  "layout-dashboard": LayoutDashboard,
  building: Building,
  "building-community": Building2,
  calendar: Calendar,
  users: Users,
  "clipboard-list": ClipboardList,
  list: List,
  template: Files,
  "file-invoice": FileText,
  checklist: SquareCheck,
  "settings-automation": Cog,
  "message-circle": MessageCircle,
  "user-star": Star,
  "user-check": UserCheck,
  "file-text": FileText,
  book: Book,
  "shopping-bag": ShoppingBag,
  "currency-dollar": DollarSign,
  "chart-bar": ChartBar,
  settings: Settings,
  "server-2": Server,
  plug: Plug,
  home: Home,
  box: Package,
  truck: Truck,
  wallet: Wallet,
  receipt: ReceiptText,
  brush: Brush,
  "calendar-days": CalendarDays,
};

/** `to` vem de dados de configuração, então usamos o Link com tipagem solta. */
const NavLink = Link as unknown as ComponentType<{
  to: string;
  activeOptions?: { exact: boolean };
  className?: string;
  "aria-current"?: "page" | undefined;
  onClick?: (() => void) | undefined;
  children?: ReactNode;
}>;

function Icon({ name }: { name: string }) {
  const Cmp = icons[name] ?? List;
  return <Cmp size={18} className="shrink-0" />;
}

function isActive(pathname: string, path: string) {
  if (path === "/") return pathname === "/";
  return pathname === path || pathname.startsWith(path + "/");
}

function useMenuRole() {
  const auth = useAuthSession();
  return auth.status === "not_required" ? "super_admin" : auth.profile?.role;
}

function localNotice(path: string) {
  if (path === "/implantacao/templates") return "Estes modelos ficam só neste navegador.";
  if (isActive(path, "/vistorias") && coreSource("inspections") === "local")
    return "Os registros desta tela ficam só neste navegador.";
  if (isActive(path, "/guia") && coreSource("guide") === "local")
    return "As edições ficam só neste navegador e não são publicadas no Guia do Hóspede.";
  if (isActive(path, "/produtos") && coreSource("products") === "local")
    return "Os produtos ficam só neste navegador e não são publicados no Guia do Hóspede.";
  return null;
}

function SidebarNav({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const role = useMenuRole();
  const selected = sidebarSection(pathname, role);
  const groups = sidebarGroups(role);
  const currentGroup = groups.find((g) => g.items.some((item) => item.id === selected));
  const [expanded, setExpanded] = useState<string | null>(
    currentGroup?.collapsible ? currentGroup.id : null,
  );

  useEffect(() => {
    setExpanded(currentGroup?.collapsible ? currentGroup.id : null);
  }, [currentGroup?.id, currentGroup?.collapsible, selected]);

  return (
    <nav
      className="admin-sidebar-nav flex flex-col gap-2 px-3 py-3 text-sm"
      aria-label="Navegação principal"
    >
      {groups.map((group) => {
        const fold = group.collapsible && (group.items.length > 1 || group.id === "local");
        const open = !fold || expanded === group.id;
        const GroupIcon =
          group.id === "local" ? Monitor : group.id === "finance" ? Wallet : SlidersHorizontal;
        return (
          <div
            key={group.id}
            className={cn(
              group.id === "system" && "border-t border-[var(--admin-sidebar-hover)] pt-2",
            )}
          >
            {fold ? (
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-3 rounded-lg px-3 text-[13px] font-medium hover:bg-[var(--admin-sidebar-hover)]",
                  currentGroup?.id === group.id && !open && "bg-[var(--admin-sidebar-active)]",
                )}
                onClick={() => setExpanded(open ? null : group.id)}
                aria-expanded={open}
                aria-controls={"menu-" + group.id}
              >
                <GroupIcon size={17} />
                <span>{group.label}</span>
                <ChevronDown
                  className={cn("ml-auto size-4 transition-transform", open && "rotate-180")}
                />
              </button>
            ) : (
              group.label && (
                <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--admin-sidebar-muted)]">
                  {group.label}
                </p>
              )
            )}
            <div
              id={"menu-" + group.id}
              hidden={!open}
              className={cn(fold && "ml-3 border-l border-[var(--admin-sidebar-active)] pl-1")}
            >
              {group.items.map((item) => {
                const active = selected === item.id;
                return (
                  <NavLink
                    activeOptions={{ exact: true }}
                    key={item.id}
                    to={item.path}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-[var(--admin-sidebar-text)] hover:bg-[var(--admin-sidebar-hover)]",
                      active && "bg-[var(--admin-sidebar-active)] font-semibold shadow-sm",
                    )}
                  >
                    <Icon name={item.icon} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({
    select: (s) => s.matches.at(-1)?.pathname ?? s.location.pathname,
  });
  const routePath = useRouterState({ select: activeRoutePath });
  const [drawer, setDrawer] = useState(false);
  const role = useMenuRole();
  const local = useAuthSession().status === "not_required";
  const blocked = blockedSectionFor(routePath, role);
  const section = blocked ? null : moduleForPath(routePath);
  const portalPreview = section?.id === "owners-portal";
  const realCalendar = !local && (role === "admin" || role === "super_admin");
  // O portal já traz o próprio <main> e a navegação fixa para celular.
  const Content = portalPreview ? "div" : "main";
  const parent = sidebarGroups(role)
    .flatMap((g) => g.items)
    .find((item) => item.id === sidebarSection(routePath, role));
  const notice = blocked ? null : localNotice(routePath.toLowerCase().replace(/\/+$/, ""));

  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  return (
    <div className="stayo-admin-theme min-h-screen bg-[var(--admin-bg)] text-[var(--admin-text)] lg:flex">
      <aside className="hidden w-60 shrink-0 bg-[var(--admin-sidebar)] text-[var(--admin-sidebar-text)] lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col">
        <Brand />
        <div className="admin-sidebar-scroll flex-1 overflow-y-auto">
          <SidebarNav pathname={pathname} />
        </div>
        <SidebarAccount />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-[var(--admin-border)] bg-[color-mix(in_srgb,var(--admin-surface)_94%,transparent)] px-4 backdrop-blur-xl lg:px-5">
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-[var(--admin-muted)] lg:hidden"
                aria-label="Abrir menu"
              >
                <Menu size={18} />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="left"
              aria-describedby={undefined}
              className="stayo-admin-theme flex w-[min(18rem,88vw)] flex-col gap-0 border-0 bg-[var(--admin-sidebar)]! p-0 text-[var(--admin-sidebar-text)]!"
            >
              <SheetTitle className="sr-only">Menu do Admin</SheetTitle>
              <Brand />
              <div className="admin-sidebar-scroll flex-1 overflow-y-auto">
                <SidebarNav pathname={pathname} onNavigate={() => setDrawer(false)} />
              </div>
              <SidebarAccount />
            </SheetContent>
          </Sheet>
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
            <Link
              to="/"
              aria-label="Início"
              className="hidden shrink-0 rounded p-1 text-[var(--admin-primary)] hover:bg-[var(--admin-info-soft)] sm:block"
            >
              <Home size={16} />
            </Link>
            {parent && section && parent.label !== section.label && (
              <>
                <NavLink
                  to={parent.path}
                  className="hidden text-[var(--admin-muted)] hover:underline sm:inline"
                >
                  {parent.label}
                </NavLink>
                <span aria-hidden className="hidden text-[var(--admin-muted)] sm:inline">
                  /
                </span>
              </>
            )}
            {section && (
              <span
                className={cn(
                  "truncate font-medium text-[var(--admin-text)]",
                  portalPreview && "hidden sm:inline",
                )}
              >
                {section.label}
              </span>
            )}
            {portalPreview && (
              <span
                role="note"
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-semibold",
                  realCalendar ? "bg-emerald-50 text-emerald-950" : "bg-amber-100 text-amber-950",
                )}
              >
                {realCalendar ? "Consulta interna" : "Prévia · Dados fictícios"}
              </span>
            )}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {local && <span className="text-xs text-[var(--admin-muted)]">Teste local</span>}
            <ModuleSearch role={role} />
          </div>
        </header>
        <Content
          className={
            portalPreview ? "min-w-0 flex-1" : "min-w-0 flex-1 overflow-x-hidden p-4 lg:p-5 xl:p-6"
          }
        >
          <div key={pathname} className={portalPreview ? "min-w-0" : "admin-page-enter min-w-0"}>
            {notice && (
              <p
                role="note"
                className="mb-3 rounded-lg border border-[var(--admin-border)] bg-[var(--admin-surface)] px-3 py-2 text-xs text-[var(--admin-muted)]"
              >
                {notice}
              </p>
            )}
            {blocked ? (
              <div
                role="alert"
                className="mx-auto mt-10 max-w-md rounded-[var(--admin-radius)] border bg-card p-6 text-center"
              >
                <p className="font-semibold">Sem acesso a {blocked.label}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Seu perfil não permite abrir esta área. Fale com um administrador se precisar.
                </p>
              </div>
            ) : (
              children
            )}
          </div>
        </Content>
      </div>
    </div>
  );
}

const adminRoleLabels: Record<string, string> = {
  super_admin: "Super admin",
  admin: "Admin",
  commercial: "Comercial",
  operations: "Operações",
  finance: "Financeiro",
  viewer: "Leitura",
};

function Brand() {
  return (
    <div className="flex items-center gap-4 border-b border-[var(--admin-sidebar-hover)] px-4 py-3">
      <StayoLogo variant="white" className="h-auto w-20" />
      <span className="max-w-20 text-[9px] font-semibold uppercase tracking-[0.16em] text-[var(--admin-sidebar-muted)]">
        Painel interno
      </span>
    </div>
  );
}

function SidebarAccount() {
  const auth = useAuthSession();
  const name =
    auth.status === "authenticated"
      ? (auth.profile?.fullName ?? auth.session?.user.email ?? "Equipe Stayo")
      : "Equipe Stayo";
  const role =
    auth.status === "authenticated" && auth.profile
      ? (adminRoleLabels[auth.profile.role] ?? auth.profile.role)
      : "Teste local";
  const initials = useMemo(
    () =>
      name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join(""),
    [name],
  );
  return (
    <div className="border-t border-[var(--admin-sidebar-hover)] p-3">
      <div className="flex items-center gap-3 rounded-[var(--admin-radius)] px-2 py-2">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--admin-sidebar-hover)] text-xs font-semibold text-[var(--admin-sidebar-text)]">
          {initials || <UserRound size={16} />}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-xs font-semibold text-[var(--admin-sidebar-text)]">
            {name}
          </strong>
          <small className="block text-[10px] text-[var(--admin-sidebar-muted)]">{role}</small>
        </span>
        {auth.status === "authenticated" && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Sair"
            title="Sair"
            onClick={() =>
              void signOut().catch(() => toast.error("Não foi possível sair. Tente novamente."))
            }
          >
            <LogOut size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}
