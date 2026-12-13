import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { canAccessModule } from "@/config/navigation";
import { dashboardPortfolioQuery } from "@/lib/api/dashboard";
import { opMovementsQuery } from "@/lib/api/op-movements-api";
import { opTasksQuery } from "@/lib/api/op-tasks";
import { isSupabaseConfigured } from "@/lib/api/supabase-client";
import { useAuthSession } from "@/lib/auth/session";
import { dashboardPeriod, dashboardSchedule, type DashboardDays } from "@/lib/dashboard";
import { localISODate } from "@/lib/local-date";

export function useDashboardSources(days: DashboardDays) {
  const auth = useAuthSession();
  const connected = isSupabaseConfigured();
  const profile =
    connected && auth.status === "authenticated" && auth.profile?.active ? auth.profile : null;
  const available = !!profile && (days === 1 || canAccessModule("bi", profile.role));
  const agenda = available && canAccessModule("operations-agenda", profile.role);
  const implementation = available && canAccessModule("implementation-list", profile.role);
  const finance =
    days === 1 && available && canAccessModule("financial-payout-report", profile.role);
  const [today, setToday] = useState(() => localISODate());
  useEffect(() => {
    const refreshDay = () => setToday(localISODate());
    const timer = window.setInterval(refreshDay, 60_000);
    window.addEventListener("focus", refreshDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDay);
    };
  }, []);
  const period = dashboardPeriod(today, days);
  const moves = useQuery({ ...opMovementsQuery(today, period.end), enabled: agenda });
  const tasks = useQuery({ ...opTasksQuery(), enabled: agenda });
  const portfolio = useQuery({
    ...dashboardPortfolioQuery(!implementation),
    enabled: implementation || finance,
  });
  const schedule = dashboardSchedule(
    period,
    agenda ? moves.data : undefined,
    agenda ? tasks.data : undefined,
  );
  return {
    connected,
    available,
    profile,
    agenda,
    implementation,
    finance,
    today,
    period,
    moves,
    tasks,
    portfolio,
    schedule,
  };
}
