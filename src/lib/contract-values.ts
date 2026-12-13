const integers = [
  "zero",
  "um",
  "dois",
  "três",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "quatorze",
  "quinze",
  "dezesseis",
  "dezessete",
  "dezoito",
  "dezenove",
];
export function words(n: number): string {
  if (n < 20) return integers[n] ?? String(n);
  if (n === 100) return "cem";
  const tens = [
    "",
    "",
    "vinte",
    "trinta",
    "quarenta",
    "cinquenta",
    "sessenta",
    "setenta",
    "oitenta",
    "noventa",
  ];
  return `${tens[Math.floor(n / 10)] ?? n}${n % 10 ? ` e ${integers[n % 10]}` : ""}`;
}
const hundreds = [
  "",
  "cento",
  "duzentos",
  "trezentos",
  "quatrocentos",
  "quinhentos",
  "seiscentos",
  "setecentos",
  "oitocentos",
  "novecentos",
];
function upTo999(n: number): string {
  if (n < 100) return words(n);
  if (n === 100) return "cem";
  const r = n % 100;
  return `${hundreds[Math.floor(n / 100)]}${r ? ` e ${words(r)}` : ""}`;
}
function integerWords(n: number): string {
  const th = Math.floor(n / 1000),
    rest = n % 1000;
  const parts = [
    th ? (th === 1 ? "mil" : `${upTo999(th)} mil`) : "",
    rest ? upTo999(rest) : "",
  ].filter(Boolean);
  return parts.length === 2 && (rest < 100 || rest % 100 === 0)
    ? parts.join(" e ")
    : parts.join(" ");
}
/** Valor por extenso em reais, com centavos exatos (até 999.999,99). */
export function reais(value: number): string {
  const total = Math.round(value * 100);
  const n = Math.floor(total / 100),
    c = total % 100;
  const cents = c ? `${words(c)} ${c === 1 ? "centavo" : "centavos"}` : "";
  if (n === 0) return cents || "zero reais";
  const whole = `${integerWords(n)}${n === 1 ? " real" : " reais"}`;
  return cents ? `${whole} e ${cents}` : whole;
}
/** Data civil existente no formato AAAA-MM-DD (recusa 31/02, 31/04 etc.). */
export function isValidCivilDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    y >= 1900 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}
