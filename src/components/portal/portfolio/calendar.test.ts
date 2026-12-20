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
  stayPeriod,
  guideSchedule,
  visibleGuideStays,
  uncertain,
  type Night,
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

const booking: Night = {
  state: "occupied",
  quality: "partial",
  arrival: null,
  departure: null,
  checkIn: "2026-12-27",
  checkOut: "2027-01-02",
  origin: "Airbnb",
};

function guide(row: Night, props: Partial<Property> = {}) {
  return nightAt(
    {
      ...sample,
      lastReliableAt: null,
      validThrough: null,
      guideStatus: "ready",
      nights: { [day]: row },
      ...props,
    },
    day,
    before,
  );
}

it("mostra no Guia a origem e o período completo sem inventar movimentos", () => {
  const night = guide({ ...booking, arrival: true, continues: true });
  expect(night).toEqual(booking);
  expect(movement(night)).toBe("");
  expect(stayPeriod(night)).toBe("27/12/2026 a 02/01/2027 · 6 noites");
  expect(stayPeriod(guide({ ...booking, checkIn: day, checkOut: "2027-01-01" }))).toBe(
    "31/12/2026 a 01/01/2027 · 1 noite",
  );
});

it("o Guia ignora origem desconhecida, livre e detalhes de bloqueio ou conflito", () => {
  expect(
    guide({ ...booking, origin: "texto interno" as NonNullable<Night["origin"]> }).origin,
  ).toBeUndefined();
  expect(guide(free, { validThrough: deadline, lastReliableAt: sample.lastReliableAt })).toEqual(
    uncertain,
  );
  expect(guide({ ...booking, state: "blocked" })).toEqual({
    ...uncertain,
    state: "blocked",
    quality: "partial",
  });
  expect(guide({ ...booking, quality: "conflict" })).toEqual({ ...uncertain, quality: "conflict" });
});

it("não repete o período e o canal após expirar, fora da estadia ou com datas inválidas", () => {
  for (const night of [
    guide({ ...booking, quality: "stale" }),
    guide(booking, {
      validThrough: new Date(before).toISOString(),
      lastReliableAt: sample.lastReliableAt,
    }),
    guide({ ...booking, checkOut: day }),
    guide({ ...booking, checkIn: "2027-01-01" }),
    guide({ ...booking, checkOut: "2027-02-30" }),
  ]) {
    expect(stayPeriod(night)).toBeNull();
    expect(night.origin).toBeUndefined();
  }
});

it.each(["review", "loading", "unavailable"] as const)(
  "oculta dados anteriores na carteira do Guia em %s",
  (guideStatus) => {
    expect(guide(booking, { guideStatus })).toEqual(uncertain);
  },
);

const guideMonth: Property = {
  ...sample,
  guideStatus: "ready",
  nights: {
    ...Object.fromEntries(sequence("2026-12-27", 6).map((d) => [d, booking])),
    "2027-01-02": { ...booking, checkIn: "2027-01-02", checkOut: "2027-01-03" },
    "2027-01-03": { ...booking, state: "blocked" },
  },
};

it("lista uma vez por estadia e imóvel, mesmo na virada do mês e na troca no mesmo dia", () => {
  const december = monthDays(day);
  const january = monthDays("2027-01-01");
  const first = {
    origin: "Airbnb",
    checkIn: "2026-12-27",
    checkOut: "2027-01-02",
    duration: "6 noites",
  };
  expect(visibleGuideStays(guideMonth, december, before)).toEqual([first]);
  expect(visibleGuideStays(guideMonth, january, before)).toEqual([
    first,
    { origin: "Airbnb", checkIn: "2027-01-02", checkOut: "2027-01-03", duration: "1 noite" },
  ]);
  expect(visibleGuideStays(guideMonth, sequence("2027-01-03", 7), before)).toEqual([]);
  expect(visibleGuideStays({ ...guideMonth, ref: "b", nights: {} }, december, before)).toEqual([]);
});

it("não mostra estadias em revisão, sem leitura vigente ou de uma demonstração", () => {
  expect(visibleGuideStays(guideMonth, [day], cut)).toEqual([]);
  expect(visibleGuideStays({ ...sample, nights: guideMonth.nights }, [day], before)).toEqual([]);
  for (const guideStatus of ["review", "loading", "unavailable"] as const) {
    expect(visibleGuideStays({ ...guideMonth, guideStatus }, [day], before)).toEqual([]);
  }
});

it("retém o período se uma noite estiver em conflito, desconhecida, bloqueada ou vencida", () => {
  for (const changed of [
    undefined,
    uncertain,
    { ...booking, state: "unknown" as const },
    { ...booking, state: "blocked" as const },
    { ...booking, quality: "conflict" as const },
    { ...booking, quality: "stale" as const },
    { ...booking, checkOut: "2027-01-04" },
  ]) {
    const nights = { ...guideMonth.nights, [day]: changed };
    expect(visibleGuideStays({ ...guideMonth, nights }, monthDays(day), before)).toEqual([]);
  }
});

it("oculta o canal divergente sem inventar uma segunda estadia", () => {
  const nights = { ...guideMonth.nights, [day]: { ...booking, origin: "Direta" as const } };
  const stays = visibleGuideStays({ ...guideMonth, nights }, monthDays(day), before);
  expect(stays).toHaveLength(1);
  expect(stays[0]?.origin).toBeUndefined();
});

it("marca somente as datas previstas das reservas visíveis e autorizadas", () => {
  const january = monthDays("2027-01-01");
  const { scheduled } = guideSchedule(guideMonth, january, before);
  expect([...scheduled]).toEqual([
    ["2027-01-02", "Saída e entrada previstas"],
    ["2027-01-03", "Saída prevista"],
  ]);
  expect(nightAt(guideMonth, "2027-01-03", before).state).toBe("blocked");
  expect([...guideSchedule(guideMonth, monthDays(day), before).scheduled]).toEqual([
    ["2026-12-27", "Entrada prevista"],
  ]);
  expect(guideSchedule(guideMonth, january, cut).scheduled.size).toBe(0);
  expect(
    guideSchedule({ ...guideMonth, guideStatus: "review" }, january, before).scheduled.size,
  ).toBe(0);
});

it("a saída não libera a noite e não há previsão se o período estiver em conflito", () => {
  const days = sequence("2026-12-27", 7);
  const onlyStay = { ...guideMonth, nights: { ...guideMonth.nights, "2027-01-02": undefined } };
  expect(guideSchedule(onlyStay, days, before).scheduled.get("2027-01-02")).toBe("Saída prevista");
  expect(nightAt(onlyStay, "2027-01-02", before).state).toBe("unknown");
  const conflict = { ...uncertain, quality: "conflict" as const };
  const property = { ...onlyStay, nights: { ...onlyStay.nights, [day]: conflict } };
  expect(guideSchedule(property, days, before).scheduled.size).toBe(0);
});

it.each(["blocked", "owner_use", "maintenance", "renovation"] as const)(
  "o Guia preserva %s sem expor origem, datas da reserva ou movimento",
  (state) => {
    expect(guide({ ...booking, state })).toEqual({ ...uncertain, state, quality: "partial" });
  },
);
