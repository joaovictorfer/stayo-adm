import { localISODate } from "../local-date";

// A vigência segue o dia civil de São Paulo. O relógio do aparelho serve só
// para medir o tempo decorrido. Não presumir fuso do navegador nem dias de 24 h.
export function accessDayEnd(today: string, serverNow: number): number {
  if (!Number.isSafeInteger(serverNow) || Math.abs(serverNow) > 8e15) return NaN;
  if (localISODate(new Date(serverNow)) !== today) return NaN;
  let within = serverNow;
  let after = within + 30 * 60 * 60 * 1000;
  // Primeira mudança de dia, inclusive nas datas históricas com horário de verão.
  while (after - within > 1) {
    const middle = within + Math.floor((after - within) / 2);
    if (localISODate(new Date(middle)) === today) within = middle;
    else after = middle;
  }
  return after;
}
