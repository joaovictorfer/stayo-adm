// Alvo isolado, fora do site operacional. Apenas dados sintéticos.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Portfolio } from "../../src/components/portal/portfolio/Portfolio";
import { addDaysISO } from "../../src/lib/local-date";
import {
  sequence,
  type Night,
  type Property,
} from "../../src/components/portal/portfolio/calendar";
import "../../src/styles.css";

const today = "2026-12-16";
const now = Date.parse("2026-12-16T13:20:00-03:00");
function unit(label: string, offset: number, complete: boolean): Property {
  const nights: Property["nights"] = {};
  const after = (n: number) => addDaysISO(today, n);
  for (const date of sequence(after(-92), 190)) {
    const distance = (Date.parse(date) - Date.parse(today)) / 86400000;
    const day = (distance + offset + 210) % 21;
    const state: Night["state"] =
      day <= 2 || day >= 18
        ? "occupied"
        : day === 6
          ? "maintenance"
          : day === 9 || day === 10
            ? "owner_use"
            : day === 13
              ? "blocked"
              : day === 15 && offset > 0
                ? "renovation"
                : "free";
    const gap = !complete && offset > 0 && distance >= 0 && distance <= 1;
    nights[date] = gap
      ? { state: "unknown", quality: "partial", arrival: null, departure: null }
      : {
          state,
          quality: "verified",
          arrival: day === 0 || day === 18,
          departure: day === 0 || day === 3,
          continues: state === "occupied" && day !== 0 && day !== 18,
        };
  }
  return {
    ref: String(offset),
    label,
    nights,
    lastReliableAt: new Date(now - 360000).toISOString(),
    validThrough: new Date(now + 600000).toISOString(),
  };
}
export function CalendarPreview() {
  const [complete, check] = useState(false);
  const [open, show] = useState(true);
  return (
    <>
      <aside
        style={{
          background: "#234d47",
          color: "white",
          display: "flex",
          gap: 12,
          alignItems: "center",
          flexWrap: "wrap",
          justifyContent: "center",
          fontSize: 14,
          padding: "10px 14px",
        }}
      >
        <strong>Prévia privada · Dados fictícios</strong>
        <a style={{ textDecoration: "underline" }} href="/previa-anterior.html">
          Ver prévia anterior
        </a>
      </aside>
      {open ? (
        <Portfolio
          status="ready"
          properties={[unit("Serra · A302", 0, complete), unit("Bosque · B204", 4, complete)]}
          today={today}
          now={now}
          refreshing={false}
          rangeError={false}
          onRange={() => {}}
          retry={() => check(true)}
          exit={() => show(false)}
        />
      ) : (
        <main className="mx-auto max-w-md space-y-5 px-6 py-16 text-center">
          <h1 className="text-2xl font-semibold">Você saiu da prévia</h1>
          <button
            className="rounded-full bg-[#234d47] px-6 py-3 text-white"
            onClick={() => {
              check(false);
              show(true);
            }}
          >
            Reabrir demonstração
          </button>
        </main>
      )}
    </>
  );
}
createRoot(document.getElementById("preview")!).render(<CalendarPreview />);
