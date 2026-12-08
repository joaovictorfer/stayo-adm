# Relatório de repasse mensal e anual — ajuste conforme PDF de referência

## Objetivo
Alinhar tela e PDF (mensal e anual) ao modelo anexado, reaproveitando a integração financeira v1.2, com o mesmo cálculo nos dois lugares e competência pela data de entrada.

## 1. Bruto para divisão
- Passa a ser só a hospedagem: parte STAYO (sem limpeza) + parte do proprietário.
- Limpeza e taxa do Airbnb saem uma única vez.
- Quando a origem for o repasse líquido do Airbnb, a taxa já veio descontada e não é descontada de novo.
- Valor desconhecido aparece como "Não informado", nunca zero.

## 2. Detalhamento
Colunas: Hóspede | CPF | Entrada e saída | Plataforma | Bruto para divisão | STAYO (% e R$) | Proprietário (% e R$).
- Centavos conciliados do Airbnb preservados.
- Percentual conforme a regra vigente em cada reserva (20/80 padrão; exceções existentes mantidas).

## 3. Correções do B103 (dados)
1. Ler o PDF anexado e as reservas atuais do B103 para confirmar cada caso antes de alterar.
2. Viviane RSV-00201: excluir só deste demonstrativo (marcação de exclusão), histórico preservado.
3. "Hóspede Stays": buscar nome e documento na API Central e preencher.
4. Rafael e Paula: completar dados; Rafael/Narciso: identificar sobreposição de datas e resolver (pergunto qual é a correta se a fonte não decidir).
5. Josiane (taxa) e Simão (classificação): confirmar com a fonte; se não houver dado, ficam pendentes e listados.
6. Luis Wickert HMM25AH9ZE: incluir apenas financeiramente, com checagem de duplicidade pelo código, sem criar tarefas operacionais retroativas.
Toda alteração de dados será mostrada antes e feita só com sua aprovação.

## 4. Pagamentos
- B103 recebe direto do Airbnb desde dez/2025: participação do proprietário nunca aparece como dívida da STAYO.
- Três blocos separados: valor calculado, pagamento confirmado, pendente de comprovação.

## 5. PDF
- Organização visual do anexo: imóvel, proprietário, período, totais, tabela legível, assinatura manuscrita no encerramento (imagem enviada por você).
- Com pendências: título "Parcial" e lista dos registros pendentes. Conciliação completa: relatório definitivo.

## Entrega
- PDF atualizado do B103 (mensal e anual 2026).
- Lista objetiva: registros corrigidos e registros que ainda impedem o fechamento.

## Detalhes técnicos
- Cálculo central em `src/lib/payout-statement.ts` (novo `splitBase` + flag `feeAlreadyNetted`), consumido por tela, `payout-pdf`, `payout-annual-pdf` e prontidão de pagamento.
- Exclusão do demonstrativo via campo/flag existente em reservas de repasse ou nova coluna `excluded_from_statement` (migração mínima se necessário).
- Inclusão de HMM25AH9ZE pelo import existente (upsert por `central_reservation_id`), sem disparar rotinas de limpeza.
- Testes: bruto sem dupla taxa, percentuais por reserva, desconhecido ≠ zero, exclusão, recebimento direto sem dívida, status parcial/definitivo.
