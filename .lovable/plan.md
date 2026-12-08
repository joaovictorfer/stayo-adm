# Relatório de repasse anual (para contabilidade)

## O que muda para você
Na tela **Relatório de repasse**, ao lado de "Mês de referência", entra uma escolha de período:
- **Mês** (como hoje)
- **Ano inteiro** — escolhe o ano (ex.: 2026) e se quer:
  - **Só meses fechados** (até o mês passado), ou
  - **Ano completo**, incluindo meses futuros marcados como **"Previsto"** (reservas já feitas que ainda não aconteceram).

Com "Ano inteiro" a tela mostra:
1. **Resumo do ano**: total de reservas, valor bruto, recebido direto pelo Airbnb, taxas, administração STAYO, despesas, total já repassado e saldo.
2. **Quadro mês a mês** (janeiro a dezembro): reservas, bruto, parte do proprietário, repassado e saldo de cada mês; meses futuros com selo "Previsto"; meses com valor faltando com aviso "Incompleto".
3. **Lista de todas as reservas do ano** agrupadas por mês, com canal, período, hóspede e valores.

## PDF anual
Botão **Gerar PDF** passa a gerar o **Informe anual de repasses** com o mesmo visual Cobalto do mensal:
- Capa com proprietário (nome e CPF completo), imóvel e ano.
- Resumo anual e quadro mês a mês.
- Reservas do ano por mês.
- Aviso claro quando o relatório inclui valores previstos ou meses incompletos ("documento informativo — valores previstos sujeitos a alteração").
- Nome do arquivo: `Informe-anual-2026-VENETO-B103.pdf`.

O PDF é baixado no seu aparelho, como o mensal; nada é publicado no portal.

## O que não muda
- Cálculo de cada mês continua o mesmo (competência pelo mês do check-in, taxas e regras atuais, C203 e Ravena mantidos).
- Nenhum valor novo é gravado: o anual é a soma dos meses.

## Detalhes técnicos
- `src/lib/payout-statement.ts`: nova `computeAnnualStatement(year, ...)` que chama `computeStatement` para cada competência e soma; marca meses `> previousCompetence()` como previstos e propaga `incompleteCount`.
- Busca de reservas/despesas/repasses por intervalo `AAAA-01-01..AAAA-12-31` em uma única consulta por tabela (reuso das consultas atuais com filtro de período).
- `financeiro.repasses.tsx`: estado `period = month | year` na URL (`?periodo=ano&ano=2026&futuros=1`), seletor de ano reaproveitando o estilo do MonthPicker.
- `src/lib/pdf/payout-pdf.ts`: novo layout `buildAnnualPayoutPdf` reutilizando fontes, paleta, cabeçalho/rodapé e medição de quebra de linha; no anual o bloqueio por linhas incompletas vira aviso (para não impedir o envio à contabilidade), mantido o bloqueio no mensal.
- Testes: soma anual = soma dos 12 meses; meses futuros marcados como previstos; opção "só fechados" exclui meses futuros.
