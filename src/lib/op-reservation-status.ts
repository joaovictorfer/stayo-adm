const webCheckinLabels = new Map([
  ["not_sent", "Não enviado"],
  ["pending", "Pendente"],
  ["completed", "Concluído"],
  ["submitted", "Enviado"],
  ["approved", "Aprovado"],
  ["reviewed", "Revisado"],
  ["rejected", "Recusado"],
]);

export function webStatus(value: string | null | undefined): string {
  return webCheckinLabels.get(value ?? "") ?? "Não informado";
}
