import { expect, it } from "vitest";
import {
  monthDays,
  monday,
  shiftMonth,
  movement,
  nextMovement,
  nightAt,
  sequence,
  type Property,
} from "./calendar";

const day = "2026-12-31";
const deadline = "2026-12-31T23:59:00-03:00";
const cut = Date.parse(deadline);
const before = cut - 1;
const free = { state: "free", quality: "verified", arrival: false, departure: false } as const;
const sample: Property = {
  ref: "a",
  label: "A",
  validThrough: deadline,
  lastReliableAt: "2026-12-31T23:50:00-03:00",
  nights: {
    [day]: free,
    "2027-01-01": { ...free, state: "occupied", arrival: true, departure: true },
  },
};

it("muda o mês e conserva o dia quando possível", () => {
  expect(shiftMonth("2028-01-31", 1)).toBe("2028-02-29");
  expect(monthDays("2027-02-14")).toHaveLength(28);
  expect(shiftMonth("2027-01-01", -1)).toBe("2026-12-01");
});
it("a semana começa na segunda e não perde a virada do ano", () => {
  expect(sequence(monday("2027-01-03"), 7)).toEqual([
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    day,
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
});
it("retira a disponibilidade exatamente no vencimento", () => {
  expect(nightAt(sample, day, before).state).toBe("free");
  expect(nightAt(sample, day, cut).state).toBe("unknown");
  expect(nightAt({ ...sample, validThrough: null }, day, before).state).toBe("unknown");
  expect(nightAt(sample, "2027-01-03", before).state).toBe("unknown");
});
it.each(["partial", "conflict", "unavailable", "stale"] as const)(
  "não anuncia livre com leitura %s",
  (quality) => {
    expect(
      nightAt({ ...sample, nights: { [day]: { ...free, quality, departure: true } } }, day, before),
    ).toMatchObject({ state: "unknown", departure: null });
  },
);
it("preserva impedimento vencido sem os movimentos", () => {
  expect(nightAt(sample, "2027-01-01", cut)).toEqual({
    state: "occupied",
    quality: "stale",
    arrival: null,
    departure: null,
  });
});
it("identifica troca no mesmo dia sem atravessar lacunas", () => {
  expect(movement(nightAt(sample, "2027-01-01", before))).toBe("Saída e entrada");
  expect(nextMovement(sample, day, before)).toBe("Saída e entrada em 1 de jan");
  expect(nextMovement(sample, "2026-12-29", before)).toBeNull();
});

it("não aceita leitura ausente, futura ou fora do fuso e nem uma entrada em noite livre", () => {
  for (const lastReliableAt of [null, "2026-12-31T23:51:00", deadline]) {
    expect(nightAt({ ...sample, lastReliableAt }, day, before).state).toBe("unknown");
  }
  expect(
    nightAt({ ...sample, nights: { [day]: { ...free, arrival: true } } }, day, before).state,
  ).toBe("unknown");
});
