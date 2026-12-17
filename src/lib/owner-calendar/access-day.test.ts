import { expect, it } from "vitest";
import { accessDayEnd } from "./access-day";

it.each([
  ["2026-12-31", "2026-12-31T23:59:59.000Z", "2027-01-01T03:00:00.000Z"],
  ["2026-12-31", "2027-01-01T02:59:59.999Z", "2027-01-01T03:00:00.000Z"],
  ["2027-01-01", "2027-01-01T03:00:00.000Z", "2027-01-02T03:00:00.000Z"],
  ["2028-02-29", "2028-02-29T12:00:00.000Z", "2028-03-01T03:00:00.000Z"],
  ["2018-11-04", "2018-11-04T03:00:00.000Z", "2018-11-05T02:00:00.000Z"],
  ["2019-02-16", "2019-02-16T02:00:00.000Z", "2019-02-17T03:00:00.000Z"],
])("limita a leitura de %s a partir de %s à mudança do dia em São Paulo", (today, at, end) => {
  expect(accessDayEnd(today, Date.parse(at))).toBe(Date.parse(end));
});
it("recusa data local incompatível, timestamp incorreto e relógio inválido", () => {
  for (const time of [Date.parse("2027-01-01T03:00:00Z"), NaN, Infinity, 1e25]) {
    expect(accessDayEnd("2026-12-31", time)).toBeNaN();
  }
});
