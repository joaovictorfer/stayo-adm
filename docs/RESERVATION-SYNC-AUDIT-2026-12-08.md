# Auditoria da busca e conciliação — Vêneto B103

Conferência somente de leitura em 08/12/2026. Nenhuma importação real, alteração histórica, pagamento ou publicação foi realizada.

## Resultado

- Busca anual anterior concentrava o ano inteiro em uma chamada, com consultas por reserva em sequência. Chamadas administrativas observadas duraram 153–158 s; o nome da função não veio nos registros.
- Agora a tela faz uma chamada por mês, mostra andamento e permite repetir somente meses com falha. As consultas do mesmo mês usam até três reservas simultâneas, no máximo seis leituras externas.
- Paginação truncada/repetida interrompe a reconciliação. Falhas de consulta/gravação são exibidas; valores anteriores e ajustes manuais são preservados.
- Competências com repasses já registrados, pagamentos diretos confirmados e reservas com rotinas concluídas/canceladas são protegidas de alterações pela sincronização.
- Busca operacional manual/silenciosa informa atualização parcial sem cobrir a tela. A recorrência retorna resultado parcial, em vez de sucesso integral.
- A consulta do Calendário já usava a chave op-movements e era invalidada pelo botão: a suspeita inicial de chave op-calendar não se confirmou. Nenhuma alteração adicional foi necessária nessa chave.

## Consulta real ao STAYO APP

32 consultas financeiras somente de leitura, com três simultâneas: 31 HTTP 200 e uma HTTP 404. As 31 respostas válidas declararam os campos financeiros completos; 28 declararam pagamento direto confirmado e três não aplicável. Isso confirma que o endpoint v1.2 já está disponível nesta credencial. Não confirma que os registros locais foram corrigidos.

**Divergência principal:** os 32 registros locais continuam com fluxo STAYO e a modalidade contratual local está vazia. Reimportação não troca automaticamente esse fluxo. A correção por registro depende de conciliação explícita para não converter participação do proprietário em dívida STAYO.

| Reserva | Entrada | Consulta financeira | Completude no App | Pagamento direto no App | Fluxo local |
|---|---|---|---|---|---|
| RSV-00041 | 2026-01-05 | 200 | complete | confirmed | stayo |
| RSV-00093 | 2026-01-10 | 200 | complete | confirmed | stayo |
| RSV-00090 | 2026-01-19 | 200 | complete | confirmed | stayo |
| RSV-00260 | 2026-02-01 | 200 | complete | confirmed | stayo |
| RSV-00095 | 2026-02-13 | 200 | complete | confirmed | stayo |
| RSV-00192 | 2026-03-28 | 200 | complete | confirmed | stayo |
| RSV-00228 | 2026-04-18 | 200 | complete | confirmed | stayo |
| RSV-00554 | 2026-05-01 | 200 | complete | confirmed | stayo |
| RSV-00111 | 2026-06-03 | 200 | complete | confirmed | stayo |
| RSV-00155 | 2026-06-06 | 200 | complete | confirmed | stayo |
| RSV-00120 | 2026-06-19 | 200 | complete | confirmed | stayo |
| RSV-00154 | 2026-06-22 | 200 | complete | confirmed | stayo |
| RSV-00141 | 2026-06-28 | 404 | Não consultado | Não consultado | stayo |
| RSV-00221 | 2026-07-01 | 200 | complete | confirmed | stayo |
| RSV-00179 | 2026-07-06 | 200 | complete | confirmed | stayo |
| RSV-00017 | 2026-07-10 | 200 | complete | confirmed | stayo |
| RSV-00009 | 2026-07-13 | 200 | complete | confirmed | stayo |
| RSV-00159 | 2026-07-22 | 200 | complete | confirmed | stayo |
| RSV-00313 | 2026-07-22 | 200 | complete | confirmed | stayo |
| RSV-00015 | 2026-07-25 | 200 | complete | not_applicable | stayo |
| RSV-00330 | 2026-07-30 | 200 | complete | confirmed | stayo |
| RSV-00333 | 2026-08-04 | 200 | complete | confirmed | stayo |
| RSV-00356 | 2026-09-05 | 200 | complete | confirmed | stayo |
| RSV-00398 | 2026-10-10 | 200 | complete | confirmed | stayo |
| RSV-00426 | 2026-10-18 | 200 | complete | confirmed | stayo |
| RSV-00435 | 2026-10-23 | 200 | complete | confirmed | stayo |
| RSV-00432 | 2026-10-25 | 200 | complete | confirmed | stayo |
| RSV-00201 | 2026-10-27 | 200 | complete | not_applicable | stayo |
| RSV-00449 | 2026-10-31 | 200 | complete | confirmed | stayo |
| RSV-00474 | 2026-11-12 | 200 | complete | confirmed | stayo |
| RSV-00466 | 2026-11-18 | 200 | complete | confirmed | stayo |
| RSV-00437 | 2026-12-23 | 200 | complete | not_applicable | stayo |

## Registros que ainda exigem decisão

- **RSV-00141 — Josiane:** HTTP 404 no financeiro; não há base para completar a taxa por estimativa. Requer correção ou esclarecimento no STAYO APP.
- **RSV-00015 — Simão:** financeiro completo, pagamento direto não aplicável; classificação do uso pelo proprietário continua precisando de confirmação.
- **RSV-00201 — Viviane:** ainda está no registro local e sem exclusão do demonstrativo. Nenhuma alteração histórica feita nesta etapa.
- **RSV-00437 — dezembro futuro:** pagamento direto não aplicável no App; não tratar previsão como recebimento confirmado.
- **RSV-00313 Rafael / RSV-00159 Narciso:** continuam com entradas sobrepostas em 22/07; conciliar qual registro representa a hospedagem válida.
- **Luis Wickert — RSV-00554:** agora existe no Admin e o financeiro real respondeu completo/confirmado; não criar segunda reserva. Não verifiquei o identificador externo HMM25AH9ZE nesta rodada.
- Os cinco registros antes chamados Hóspede Stays já têm nomes locais, mas seguem sem documento local; não inventar CPF. Outros hóspedes estrangeiros/sem documento também não devem receber CPF fictício.

## Validação

- **136 testes passaram** em 13 arquivos: transporte, contrato v1.2, importação repetida, atualização, ajuste manual, resposta incompleta, falha de consulta/gravação, paginação, concorrência, pagamentos e preservação de registros quitados. Testes de importação/gravação são simulados em memória.
- Navegador autenticado, computador 1280 px e celular 390 px: 12 meses, falha simulada em fevereiro e nova tentativa somente desse mês; nenhum erro de execução ou transbordamento. Os resultados da atualização na interface foram simulados: nenhuma gravação real.
- Resumo, Painel, Calendário, Agenda e Limpeza conferidos no navegador com falhas simuladas. Corrigida a sobreposição causada por avisos flutuantes, usando aviso junto ao botão.
- Rotina automática e gatilho do banco conferidos por leitura de código; não executados em produção para evitar importação real.
- As falhas 503 de inicialização do serviço publicado vistas às 17h/17h30 não são erros financeiros e não estão certificadas como resolvidas por estas mudanças. Não há evidência para recomendar aumento da instância.

## Limites restantes

Sem publicação, não é possível certificar redução de tempo no site publicado. A execução real de importação e a correção histórica da modalidade do B103 não foram feitas. Dados financeiros completos no App não removem automaticamente divergências, sobreposições ou falta de documentos no Admin.
