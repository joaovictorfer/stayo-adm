# Adaptação financeira v1.2 — STAYO Admin

Atualização de 08/12/2026. Etapa sem publicação, pagamentos, sincronização produtiva ou alteração de registros históricos.

## 1. Contrato confirmado no código do STAYO APP

Fonte conferida: projeto **Stayo App**, snapshot do commit `96b2f299`.

- Endpoint financeiro por reserva: `GET /api/v1/finance/receivables/{reservation_id}`.
- Escopo exigido pelo endpoint: `finance:read`.
- Envelope: o recebível está exatamente em `response.data`.
- Campos utilizados: `reservation_id`, `financial_completeness`, `missing_fields`, `field_status`, `values` e `direct_payout`.
- Valores: `values.gross`, `values.cleaning`, `values.channel_commission`, todos em `cents`.
- Pagamento direto: `direct_payout.payout_status`, `owner_share_calculated`, `owner_received_direct`, `proven` e `stayo_liability_recognized`.
- Versão no código-fonte: `FINANCE_INTEGRATION_VERSION = finance-v1.2.0-2026-12-08`, em `src/lib/api-v1/finance-model.ts`.
- A resposta individual não traz `integration_version`; no contrato atual, esse campo aparece no resumo financeiro. O Admin identifica localmente a última leitura que passou pelo mapeamento v1.2, sem alegar que o item respondeu uma versão que não veio no payload.

O endpoint antigo `GET /api/v1/admin/reservations/{id}/statement` continua sendo usado para o titular e como compatibilidade documentada. Seu objeto `finance` não contém os campos v1.2 e não comprova conciliação. Não há mais busca em `receivable`, `finance.receivable`, `finance` ou outros caminhos presumidos.

## 2. Comportamento antes da publicação

- Dados existentes e observações da equipe são preservados.
- Reservas da integração anterior são identificadas como `legacy_unreconciled` em uma nova sincronização; as já gravadas sem marcador continuam identificáveis pelo vínculo Central sem o marcador local da última leitura v1.2.
- A origem legada mantém o saldo visível e as obrigações das reservas recebidas pela STAYO, mas torna o balancete preliminar e impede Pix e PDF mensal.
- Campo desconhecido não vira zero. Ao reimportar um item existente, o último valor é mantido e o marcador de pendência impede tratá-lo como definitivo.
- Falha do statement ou de uma leitura financeira já conciliada não apaga valores, pendências, CPF, observações ou versão anterior.
- Ajustes manuais continuam fora da sobrescrita da sincronização.
- O B103 continua com configuração e histórico pendentes; a proposta histórica bloqueada não foi executada.

## 3. Mesma apuração para tela, lembrete e Pix

`computeStatement` continua sendo a única apuração de saldo. `payout-payment-readiness.ts` aplica seus resultados ao pagamento.

- A tela mostra base líquida, administração e participação calculadas separadamente de pagamentos confirmados.
- O lembrete diferencia valores ausentes de pendências preliminares e mantém o saldo residual visível.
- `preparePayoutPayment` lê o contexto atual no servidor e bloqueia a preparação antes da RPC de pagamento.
- `finalizePayoutPayment` repete a validação antes de ler/enviar o comprovante; a RPC existente continua comparando o snapshot e impedindo mudanças entre preparação e confirmação.
- Pagamentos parcialmente realizados continuam descontados do saldo residual.

## 4. Reimportação isolada — apenas simulação

`sync-reimport.test.ts` usa banco e respostas inteiramente simulados em memória:

1. duas importações da mesma reserva resultam em uma única linha;
2. uma atualização altera a mesma linha;
3. ajuste manual e observação são preservados;
4. campo que passa a ausente preserva o último valor e mantém pendência;
5. falha das consultas preserva valores, pendências e origem.

Esses testes não são homologação da integração real. Nenhuma chamada produtiva de sincronização foi feita nesta etapa.

Validação final: **93 arquivos de teste e 582 testes passaram**, com verificação de tipos concluída. As prévias mensal e anual foram renderizadas e inspecionadas em todas as páginas; a tela real do B103 foi conferida em celular e computador, sem cliques em sincronização, Pix ou confirmação de pagamento.

## 5. Mensal, anual e PDF

- O anual soma somente os meses efetivamente incluídos pelo filtro.
- Meses após `lastClosed` entram apenas com “Incluir meses futuros”; ficam marcados como previstos.
- Pendências de valores, classificação, inconsistência, pagamento direto e origem legada são herdadas pelo anual.
- O PDF mensal mantém bloqueio para qualquer pendência ou origem não conciliada.
- O anual pendente é identificado como informativo/preliminar, nunca como fechamento definitivo.
- Mensal e anual informam competência pela data de check-in, separam participação calculada de pagamento confirmado e mostram saldo residual.
- A assinatura usa apenas PNG/JPG real fornecido pelo usuário, localmente, até 2 MB. Sem imagem, o encerramento declara “documento não assinado”. Nenhuma assinatura é gerada ou armazenada.

## 6. Dependências objetivas do STAYO APP

1. Publicar/disponibilizar `GET /api/v1/finance/receivables/{reservation_id}` no ambiente usado pelo Admin.
2. Conceder `finance:read` à credencial do consumidor `stayo-admin`; `admin:read` sozinho recebe 403 nesse endpoint.
3. Manter o envelope e os campos acima estáveis; qualquer mudança deve ser versionada e homologada.
4. Se o Admin precisar validar a versão declarada em cada item, incluir `integration_version` também na resposta individual. Hoje ele existe no resumo, não no detalhe.
5. Confirmar a configuração da modalidade e o histórico do B103 no App antes de qualquer proposta de correção histórica.

## 7. Limites desta etapa

- Sem publicação, pagamentos ou alterações históricas.
- Sem teste contra respostas reais publicadas do endpoint financeiro.
- A imagem real da assinatura ainda será fornecida; as prévias ficam não assinadas.
- Nenhuma migração foi aplicada: a ferramenta de migração estava desativada nesta sessão. A implementação usa apenas campos existentes.
