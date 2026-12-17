import { expect, it } from "vitest";
import {
  monthDays,
  calendarReadUntil,
  calendarWindow,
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

it("mantém o intervalo de cinco noites ao selecionar uma data e avança sem lacuna", () => {
  const range = calendarWindow("2027-01-02", day, 5);
  expect(range.start).toBe(day);
  expect(range.days).toEqual([day, "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]);
  expect(range.until).toBe("2027-01-05");
  expect(calendarWindow(range.until, day, 5).start).toBe(range.until);
});
it("consulta com fim exclusivo na virada do ano, no mês e no ano bissexto", () => {
  expect(calendarWindow(day, day, 7)).toMatchObject({ start: "2026-12-28", until: "2027-01-04" });
  expect(calendarWindow(day, day, 31)).toMatchObject({ start: "2026-12-01", until: "2027-01-01" });
  expect(calendarWindow("2028-02-02", day, 31)).toMatchObject({
    start: "2028-02-01",
    end: "2028-02-29",
    until: "2028-03-01",
  });
});
it("não confunde saída com a ocupação da próxima noite", () => {
  const checkout = { ...free, departure: true };
  const night = nightAt({ ...sample, nights: { [day]: checkout } }, day, before);
  expect(night.state).toBe("free");
  expect(movement(night)).toBe("Saída");
});
it("mantém dezembro na grade e encontra a saída de janeiro na mesma leitura", () => {
  const arrival = "2026-12-30";
  const grid = calendarWindow(arrival, arrival, 31);
  const until = calendarReadUntil(grid.until, arrival);
  expect(grid.days).toHaveLength(31);
  expect(grid.end).toBe(day);
  expect(grid.until).toBe("2027-01-01");
  expect(until).toBe("2027-01-31");
  const stay = { ...free, state: "occupied" as const };
  const p = {
    ...sample,
    nights: {
      [arrival]: { ...stay, arrival: true },
      [day]: stay,
      "2027-01-01": stay,
      "2027-01-02": { ...free, departure: true },
    },
  };
  expect(nextMovement(p, arrival, before)).toBe("Saída em 2 de jan");
  expect(nightAt(p, "2027-01-02", before).state).toBe("free");
  expect(nextMovement(p, arrival, cut)).toBeNull();
  for (const gap of [
    undefined,
    { ...stay, quality: "partial" as const },
    { ...stay, departure: null },
  ]) {
    const changed = { ...p, nights: { ...p.nights, "2027-01-01": gap } };
    expect(nextMovement(changed, arrival, before)).toBeNull();
  }
});
it("limita o detalhe individual ao 31º dia seguinte e não amplia a lista ou comparação", () => {
  const grid = calendarWindow(day, day, 31);
  expect(calendarReadUntil(grid.until, day)).toBe("2027-02-01");
  expect(calendarReadUntil("2028-03-01", "2028-02-29")).toBe("2028-04-01");
  for (const width of [5, 7, 31] as const) {
    const { until } = calendarWindow(day, day, width);
    expect(calendarReadUntil(until)).toBe(until);
  }
  const nights = Object.fromEntries(
    sequence(day, 33).map((d) => [d, { ...free, departure: false }]),
  );
  const p = { ...sample, nights };
  nights["2027-02-01"]!.departure = true;
  expect(nextMovement(p, day, before)).toBeNull();
  nights["2027-01-31"]!.departure = true;
  expect(nextMovement(p, day, before)).toBe("Saída em 31 de jan");
});
it.each(["maintenance", "blocked", "owner_use", "renovation", "occupied"] as const)(
  "preserva %s sem anunciar movimento quando falta comprovação",
  (state) => {
    const partial = { ...free, state, quality: "partial" as const, arrival: true, continues: true };
    const p = { ...sample, validThrough: null, nights: { ...sample.nights, [day]: partial } };
    expect(nightAt(p, day, before)).toEqual({
      state,
      quality: "partial",
      arrival: null,
      departure: null,
    });
    expect(movement(partial)).toBe("");
    expect(nextMovement(p, day, before)).toBeNull();
  },
);
it("mascara uma noite desconhecida mesmo se chegar com movimento", () => {
  const n = nightAt(
    { ...sample, nights: { [day]: { ...free, state: "unknown", arrival: true } } },
    day,
    before,
  );
  expect(n.quality).not.toBe("verified");
  expect(n.arrival).toBeNull();
  expect(movement(n)).toBe("");
});
it("respeita a saída ocultada na primeira noite autorizada", () => {
  const n = nightAt({ ...sample, nights: { [day]: { ...free, departure: null } } }, day, before);
  expect(n).toMatchObject({ state: "free", quality: "verified", departure: null });
  expect(movement(n)).toBe("");
});
