import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";

import { isOwnerPortalCode } from "@/lib/owner-portal-code";
import { GuideInventory } from "@/components/admin/GuideInventory";
import { useAuthSession } from "@/lib/auth/session";
import { Portfolio } from "@/components/portal/portfolio/Portfolio";
import { sequence, type Night, type Property } from "@/components/portal/portfolio/calendar";
import { addDaysISO, localISODate } from "@/lib/local-date";

export const Route = createFileRoute("/proprietarios/portal")({
  validateSearch: (input: Record<string, unknown>): { vincular?: string } => {
    const v = input["vincular"];
    return typeof v === "string" && (/^IMV-\d{5}$/.test(v) || isOwnerPortalCode(v))
      ? { vincular: v }
      : {};
  },
  head: () => ({
    meta: [
      { title: "Portal do proprietário — Stayo Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: OwnerPortal,
});

function OwnerPortal() {
  const { vincular } = Route.useSearch();
  const { status, profile } = useAuthSession();
  const navigate = Route.useNavigate();
  if (status === "not_required" || profile?.role === "commercial") return <OwnerPortalPreview />;
  if (
    status !== "authenticated" ||
    !profile?.active ||
    !["admin", "super_admin"].includes(profile.role)
  )
    return (
      <p role="alert" className="p-5">
        Sem permissão para consultar o Guia.
      </p>
    );
  return (
    <GuideInventory
      key={profile.id + ":" + (vincular ?? "")}
      focus={vincular ?? ""}
      exit={() => void navigate({ to: "/proprietarios" })}
    />
  );
}

// Somente a prévia interna. A série se repete a cada três semanas, inclusive
// ao navegar para trás. Nenhuma ficha, sessão do proprietário ou API é lida.
function sampleNight(distance: number, offset: number, complete: boolean): Night {
  if (!complete && offset > 0 && (distance === 0 || distance === 1))
    return { state: "unknown", quality: "partial", arrival: null, departure: null };
  const day = (((distance + offset) % 21) + 21) % 21;
  let state: Night["state"] = "free";
  if (day <= 2 || day >= 18) state = "occupied";
  else if (day === 6) state = "maintenance";
  else if (day === 9 || day === 10) state = "owner_use";
  else if (day === 13) state = "blocked";
  else if (day === 15 && offset > 0) state = "renovation";
  return {
    state,
    quality: "verified",
    arrival: day === 0 || day === 18,
    departure: day === 0 || day === 3,
    continues: state === "occupied" && day !== 0 && day !== 18,
  };
}

function OwnerPortalPreview() {
  const navigate = Route.useNavigate();
  const [now] = useState(Date.now);
  const today = localISODate(new Date(now));
  const [complete, setComplete] = useState(false);
  const [period, setPeriod] = useState(() => ({
    from: addDaysISO(today, -7),
    until: addDaysISO(today, 42),
  }));
  const onRange = useCallback((from: string, until: string) => {
    setPeriod((prev) => (prev.from <= from && prev.until >= until ? prev : { from, until }));
  }, []);
  const properties = useMemo(() => {
    const dates = sequence(
      period.from,
      (Date.parse(period.until) - Date.parse(period.from)) / 86400000,
    );
    function sample(label: string, offset: number): Property {
      const nights: Property["nights"] = {};
      for (const date of dates) {
        const distance = (Date.parse(date) - Date.parse(today)) / 86400000;
        nights[date] = sampleNight(distance, offset, complete);
      }
      return {
        ref: "demo-" + offset,
        label,
        nights,
        lastReliableAt: new Date(now - 360000).toISOString(),
        validThrough: new Date(now + 600000).toISOString(),
      };
    }
    return [sample("Serra · A302", 0), sample("Bosque · B204", 4)];
  }, [period, now, today, complete]);

  return (
    <div className="[&_.op-agenda]:scroll-mt-20 [&_.op-individual>section]:top-20">
      <Portfolio
        status="ready"
        properties={properties}
        today={today}
        now={now}
        refreshing={false}
        rangeError={false}
        onRange={onRange}
        retry={() => setComplete(true)}
        exit={() => void navigate({ to: "/proprietarios" })}
      />
    </div>
  );
}
