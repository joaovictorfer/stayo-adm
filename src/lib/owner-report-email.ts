/** Mensagem padrão (copiável) para enviar os relatórios mensais ao proprietário por e-mail. */
export function ownerReportEmail({
  ownerName,
  propertyName,
  competence,
}: {
  ownerName: string;
  propertyName: string;
  competence: string;
}) {
  const [y, m] = competence.split("-");
  const period = `${m}/${y}`;
  const first = ownerName.trim().split(/\s+/)[0] ?? "";
  const name = first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "";
  const subject = `Stayo | Relatórios mensais – ${propertyName} – ${period}`;
  const body = `Olá, ${name}!

Encaminhamos, em anexo, os relatórios de prestação de contas do imóvel ${propertyName}, referentes a ${period}.

Os documentos apresentam o detalhamento das reservas, dos valores apurados e dos repasses registrados no período, para seu acompanhamento e conferência.

Permanecemos à disposição para esclarecer eventuais dúvidas sobre as informações apresentadas.

Agradecemos a confiança em nosso trabalho e a parceria com a Stayo.

Atenciosamente,
Victor Fernandes
Stayo Gramado
Gestão de Locações por Temporada`;
  return { subject, body };
}
