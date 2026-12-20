import { expect, it } from "vitest";
import { meta, pid, reservationFixture } from "../stayo-central/fixtures.test-support";
import { calendarResult } from "./calendar-contract";
import { rowsSchema } from "./guide.server";
import { projectGuideNights, type GuideRow } from "./guide-nights";

const today = "2026-12-31";
const until = "2027-01-05";
const occupancy = { state: "occupied", quality: "partial", arrival: null, departure: null };
const pending = { ...occupancy, state: "unknown" };
const conflict = { ...pending, quality: "conflict" };
const block = { ...occupancy, state: "blocked" };
const dates = { checkIn: "2026-12-30", checkOut: "2027-01-02" };

function booking(overrides: Partial<GuideRow> = {}) {
  return {
    ...reservationFixture(),
    id: crypto.randomUUID(),
    channel: "Booking",
    source_channel: "Booking.com",
    checkin_date: dates.checkIn,
    checkout_date: dates.checkOut,
    ...overrides,
  };
}
function read(rows: GuideRow[], term?: { start: string; end: string | null }) {
  return projectGuideNights(rows, pid, today, until, today, term);
}

it("inclui entrada no mês anterior, preserva a virada de ano e exclui o checkout e o fim da consulta", () => {
  const stay = { ...occupancy, ...dates, origin: "Booking.com" };
  const other = booking({ checkin_date: until, checkout_date: "2027-01-08" });
  expect(read([booking(), other])).toEqual({ [today]: stay, "2027-01-01": stay });
});

it("não deduz disponibilidade com lista vazia, registros cancelados ou checkout no primeiro dia", () => {
  expect(read([])).toEqual({});
  expect(
    read([
      booking({ status: "cancelled", cancelled_at: "2026-12-20T14:00:00Z" }),
      booking({ status: "cancelled", is_block: true }),
      booking({ checkout_date: today }),
    ]),
  ).toEqual({});
});

it("não mistura duas estadias contíguas e oculta a origem e os motivos do bloqueio", () => {
  const next = {
    ...booking({ checkin_date: dates.checkOut, checkout_date: "2027-01-03", is_block: true }),
    guest_name: "Exemplo interno",
    block_reason: "Observação privada",
    block_purpose: "Teste",
  };
  const result = read([next, booking()]);
  expect(result["2027-01-01"]).toEqual({ ...occupancy, ...dates, origin: "Booking.com" });
  expect(result[dates.checkOut]).toEqual(block);
  expect(result["2027-01-03"]).toBeUndefined();
});

it.each([
  ["owner_use", "owner_use"],
  ["maintenance", "maintenance"],
  ["renovation", "renovation"],
  ["commercial", "blocked"],
  ["other", "blocked"],
  ["maintenance: assunto interno", "blocked"],
  [null, "blocked"],
  [undefined, "blocked"],
] as const)("filtra o bloqueio do Guia (%s) antes de entregá-lo ao portal", (purpose, state) => {
  const row = { ...booking({ is_block: true }), block_reason: "Observação privada" };
  const { block_purpose: _, ...legacy } = row;
  const input = purpose === undefined ? legacy : { ...row, block_purpose: purpose };
  const page = { limit: 100, count: 1, has_more: false, next_cursor: null };
  const { data } = rowsSchema.parse({ meta, data: { items: [input], page } });
  expect(data.items[0]).not.toHaveProperty("block_reason");
  const nights = read(data.items);
  const property = { ref: "a".repeat(64), guideStatus: "ready", nights };
  const result = calendarResult.parse({ from: today, until, properties: [property] });
  const safe = { ...block, state };
  expect(result.properties[0]?.nights).toEqual({ [today]: safe, "2027-01-01": safe });
});

it("retém o tipo de bloqueio se houver conflito, pendência ou vigência parcial", () => {
  const typed = booking({ is_block: true, block_purpose: "owner_use" });
  expect(read([typed, booking({ checkin_date: "2027-01-01" })])).toEqual({
    [today]: block,
    "2027-01-01": conflict,
  });
  expect(read([typed], { start: today, end: null })[today]).toEqual(block);
  expect(read([{ ...typed, status: "pending" }])[today]).toEqual(pending);
  expect(read([{ ...typed, review: true }])[today]).toEqual(pending);
  expect(read([{ ...typed, is_block: false }])[today]?.state).toBe("occupied");
});

it("retém detalhes em todas as estadias sobrepostas independentemente da ordem de chegada", () => {
  const rows = [
    booking({ checkout_date: "2027-01-04" }),
    booking({ is_block: true, checkin_date: "2027-01-01" }),
    booking({ checkin_date: "2027-01-03", checkout_date: "2027-01-06" }),
  ];
  const projected = {
    [today]: occupancy,
    "2027-01-01": conflict,
    "2027-01-02": occupancy,
    "2027-01-03": conflict,
    "2027-01-04": occupancy,
  };
  expect(read(rows)).toEqual(projected);
  expect(read(rows.reverse())).toEqual(projected);
});

it("retém detalhes até quando o conflito está fora da janela exibida", () => {
  const stay = booking();
  const earlier = booking({ status: "pending", checkout_date: today });
  expect(read([stay, earlier])).toEqual({ [today]: occupancy, "2027-01-01": occupancy });
});

it.each([
  ["airbnb", "Airbnb", "Airbnb"],
  ["Booking.com", "booking", "Booking.com"],
  ["direct", " Direta ", "Direta"],
  ["decolar.com", "decolar", "Decolar"],
] as const)(
  "mostra apenas o rótulo permitido quando os canais %s e %s concordam",
  (channel, source_channel, origin) => {
    expect(read([booking({ channel, source_channel })])[today]).toEqual({
      ...occupancy,
      ...dates,
      origin,
    });
  },
);

it.each([
  ["Airbnb", null],
  ["Airbnb", ""],
  [null, "Airbnb"],
  ["Booking", "Airbnb"],
  ["Ayrton", "Ayrton"],
  ["reserva Airbnb do cliente", "reserva Airbnb do cliente"],
  ["Booking", "booking.com/privado"],
  [null, null],
])("omite a origem ambígua, padrão ou não autorizada (%s, %s)", (channel, source_channel) => {
  expect(read([booking({ channel, source_channel })])[today]).toEqual({ ...occupancy, ...dates });
});

it.each([
  { status: "pending" },
  { status: "review" },
  { status: null },
  { status: "finished" },
  { status: "in_progress", checkin_date: "2027-01-01" },
  { cancelled_at: "2026-12-28T10:00:00Z" },
])("não divulga estadia pendente ou estado contraditório %j", (overrides) => {
  expect(read([booking(overrides)])["2027-01-01"]).toEqual(pending);
});

it("reconhece estadias em curso e encerradas somente no período compatível", () => {
  const rows = [
    booking({ status: "finished", checkout_date: today }),
    booking({ status: "in_progress", checkin_date: today }),
  ];
  const result = projectGuideNights(rows, pid, dates.checkIn, until, today);
  expect(result[dates.checkIn]?.checkOut).toBe(today);
  expect(result[today]?.checkIn).toBe(today);
});

it("a vigência inclui suas noites extremas, mas não revela datas nem origem da estadia que atravessa o limite", () => {
  const full = { ...occupancy, ...dates, origin: "Booking.com" };
  expect(read([booking()], { start: dates.checkIn, end: dates.checkOut })[today]).toEqual(full);
  expect(read([booking()], { start: dates.checkIn, end: null })[today]).toEqual(full);
  expect(read([booking()], { start: dates.checkIn, end: today })).toEqual({ [today]: occupancy });
  expect(read([booking()], { start: dates.checkIn, end: "2027-01-01" })[today]).toEqual(occupancy);
  const result = projectGuideNights([booking()], pid, dates.checkIn, until, today, {
    start: today,
    end: null,
  });
  expect(result).toEqual({ [today]: occupancy, "2027-01-01": occupancy });
});

it.each([
  { start: "2026-12-30", end: "2026-12-30" },
  { start: "2027-01-01", end: null },
  { start: "2026-02-29", end: null },
  { start: today, end: "2026-12-32" },
])("rejeita vigência inválida ou inativa %j", (term) => {
  expect(() => read([booking()], term)).toThrow("validar o calendário");
});

it.each([
  { property_id: crypto.randomUUID() },
  { property_id: null },
  { id: null },
  { id: "x" },
  { checkin_date: null },
  { checkout_date: null },
  { checkin_date: "2026-02-29" },
  { checkout_date: dates.checkIn },
  { checkout_date: "2026-12-29" },
])("rejeita o lote inteiro com identificação ou data inválida %j", (overrides) => {
  expect(() => read([booking(), booking(overrides)])).toThrow("validar o calendário");
});

it("detecta id repetido mesmo entre páginas ou no registro cancelado", () => {
  const id = "aaaaaaaa-1111-4111-8111-111111111111";
  const first = booking({ id });
  const duplicate = booking({ id: id.toUpperCase(), status: "cancelled" });
  expect(() => read([first, duplicate])).toThrow("validar o calendário");
});

it("limita a consulta a 93 noites civis e não aceita datas inválidas", () => {
  const start = "2028-02-01";
  expect(projectGuideNights([], pid, start, "2028-05-04", today)).toEqual({});
  expect(() => projectGuideNights([], pid, start, "2028-05-05", today)).toThrow();
  expect(() => projectGuideNights([], pid, start, start, today)).toThrow();
  expect(() => projectGuideNights([], pid, start, "2028-02-30", today)).toThrow();
  expect(() => projectGuideNights([], "imóvel", start, "2028-02-29", today)).toThrow();
});
