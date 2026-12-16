// Entrada independente do Admin. Não importar esta fixture em src/ ou em rotas reais.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Portfolio, type Report } from "@/components/portal/portfolio/Portfolio";
import { sequence, type Night, type Property } from "@/components/portal/portfolio/calendar";
import first from "@/assets/owner-portal-property-fallback.jpg";
import second from "@/assets/charge-demo-apartment.jpg";
import "./preview.css";

// Relógio de demonstração fixo, em Brasília. Nomes e dados sem correspondência com o piloto.
const today = "2026-12-15";
const asOf = "2026-12-15T10:04:00-03:00";
const codes = {
  O: "occupied",
  L: "free",
  M: "maintenance",
  U: "owner_use",
  R: "renovation",
  B: "blocked",
  "?": "unknown",
} as const;
function property(ref: string, label: string, pattern: string): Property {
  const nights: Property["nights"] = {};
  const dates = sequence("2026-12-01", pattern.length);
  dates.forEach((day, i) => {
    const state = codes[pattern[i] as keyof typeof codes];
    const unsure = state === "unknown";
    const night: Night = {
      state,
      quality: unsure ? "partial" : "verified",
      arrival: unsure ? null : state === "occupied" && (pattern[i - 1] !== "O" || day === today),
      departure: unsure ? null : pattern[i - 1] === "O" && (state !== "occupied" || day === today),
      continues: day === "2027-01-01" && state === "occupied" && pattern[i - 1] === "O",
    };
    nights[day] = night;
  });
  return {
    ref,
    label,
    lastReliableAt: "2026-12-15T10:00:00-03:00",
    validThrough: "2026-12-15T10:20:00-03:00",
    nights,
  };
}
const reports: Report[] = [
  {
    refs: ["a"],
    kind: "Mensal",
    period: "2026-11",
    version: 2,
    published: "10/12/2026",
    status: "Final",
    balance: "R$ 2.480,00",
    lines: [
      { label: "Hospedagens", amount: "R$ 2.650,00" },
      { label: "Despesas", amount: "− R$ 170,00" },
    ],
  },
  {
    refs: ["a"],
    kind: "Mensal",
    period: "2026-10",
    version: 1,
    published: "10/11/2026",
    status: "Final",
    balance: "R$ 1.940,00",
    lines: [{ label: "Hospedagens", amount: "R$ 1.940,00" }],
  },
  {
    refs: ["b"],
    kind: "Mensal",
    period: "2026-11",
    version: 1,
    published: "09/12/2026",
    status: "Preliminar",
    reason: "Uma despesa do período ainda está em conferência.",
  },
];
export function Preview() {
  const [closed, close] = useState(false);
  const [recovered, recover] = useState(false);
  if (closed)
    return (
      <Portfolio
        status="closed"
        retry={() => {
          recover(false);
          close(false);
        }}
      />
    );
  return (
    <Portfolio
      status="ready"
      exit={() => close(true)}
      photo={(p) => (p.ref === "a" ? first : second)}
      today={today}
      now={Date.parse(asOf)}
      retry={() => recover(true)}
      properties={[
        property(
          "a",
          "Serra · A302",
          "LLLOOOLLBBLL" + "OOOOOLLUULMLOOOLLLO" + "OOLLLLLOOOOORRLLLOOOLLLBLLLMLOO",
        ),
        property(
          "b",
          "Bosque · B204",
          "OOOLLLMMLOOLLL" +
            (recovered ? "LL" : "??") +
            "OOOLLRRLLBUULLO" +
            "OLLLBBBLLLLOOOMMLLOOLLLOOULLLOO",
        ),
      ]}
      reports={reports}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
