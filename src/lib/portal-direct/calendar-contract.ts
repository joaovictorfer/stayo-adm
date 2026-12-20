import { z } from "zod";
import { parseCalendarDate } from "../local-date";

const date = z
  .string()
  .date()
  .refine((d) => !!parseCalendarDate(d));
export const isGuideWindow = ({ from, until }: { from: string; until: string }) => {
  const a = parseCalendarDate(from);
  const b = parseCalendarDate(until);
  return !!a && !!b && from < until && b.getTime() - a.getTime() <= 93 * 86400000;
};
const night = z
  .object({
    state: z.enum(["occupied", "blocked", "owner_use", "maintenance", "renovation", "unknown"]),
    quality: z.enum(["partial", "conflict"]),
    arrival: z.null(),
    departure: z.null(),
    origin: z.enum(["Airbnb", "Booking.com", "Direta", "Decolar"]).optional(),
    checkIn: date.optional(),
    checkOut: date.optional(),
  })
  .strict()
  .refine((n) => {
    if (n.quality === "conflict" && n.state !== "unknown") return false;
    if (!n.checkIn && !n.checkOut) return !n.origin;
    return n.state === "occupied" && !!n.checkIn && !!n.checkOut && n.checkIn < n.checkOut;
  })
  .transform(({ checkIn, checkOut, origin, ...n }) => ({
    ...n,
    ...(checkIn && checkOut ? { checkIn, checkOut } : {}),
    ...(origin ? { origin } : {}),
  }));
const item = z
  .object({
    ref: z.string().regex(/^[0-9a-f]{64}$/),
    guideStatus: z.enum(["ready", "unavailable", "review"]),
    nights: z.record(date, night),
  })
  .strict();
export const calendarResult = z
  .object({
    from: date,
    until: date,
    properties: z.array(item),
  })
  .strict()
  .refine(
    (v) =>
      isGuideWindow(v) &&
      new Set(v.properties.map((p) => p.ref)).size === v.properties.length &&
      v.properties.every((p) =>
        Object.entries(p.nights).every(
          ([day, n]) =>
            p.guideStatus === "ready" &&
            day >= v.from &&
            day < v.until &&
            (!n.checkIn || (day >= n.checkIn && day < n.checkOut!)),
        ),
      ),
  );
