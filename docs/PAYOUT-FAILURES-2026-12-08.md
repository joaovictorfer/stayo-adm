# Falhas do informe B103 — conferência das 21h06 UTC

## Evidência real, somente leitura

- Relatório anual reproduzido na conta administrativa: 31 reservas entre janeiro e novembro (dezembro excluído por filtro de meses futuros), 29 registros pendentes; nenhum erro JavaScript observado.
- 32 consultas reais ao statement do STAYO APP: todas HTTP 200. 19 respostas com CPF, 13 sem CPF. Não registrar nem divulgar documentos nesta auditoria.
- CPF é lido de `data.titular_guest.cpf`; importação existente só aceita titular `resolved` e CPF válido. A disponibilidade no App não significa que o documento já foi importado ao Admin.
- Cinco registros iniciais RSV-00041, RSV-00093, RSV-00090, RSV-00260 e RSV-00095 ainda retornaram titular `missing`, sem CPF.
- Modalidade local do B103 continua não configurada; reservas mantêm fluxo anterior STAYO. Reimportação não reconcilia esse fluxo automaticamente.
- Junho inteiro aparece desconhecido porque ao menos uma reserva tem valor ausente. Não substituir total completo por soma parcial sem identificação.
- Sem episódio aberto de indisponibilidade; nenhuma requisição HTTP 5xx encontrada na janela 20h45–21h07 UTC. Isso não prova que pendências financeiras foram resolvidas.

## Correções de apresentação

- Pagamento direto com modalidade pendente deixa de aparecer como R$ 0,00 confirmado.
- Saldo residual anual com recebedor pendente aparece como desconhecido, não como dívida atribuída à STAYO. Cálculo operacional e obrigações válidas não foram alterados.
- Lista anual identifica recebedor a conciliar em vez de afirmar administração pela STAYO para os registros divergentes.
- PDF anual enumera os registros pendentes e respectivos motivos; permanece parcial.

## Pendências não corrigidas nesta análise

- Conciliar modalidade/histórico do B103 e confirmações por reserva, mediante autorização específica; não sobrescrever registros históricos ao atualizar valores.
- Importação de CPF ainda não executada: há proteção de competências pagas, recebimentos diretos confirmados e rotinas concluídas. Essas proteções não foram removidas para forçar atualização de documento.
- 13 respostas sem CPF dependem de cadastro/documento válido e liberação no STAYO APP; não inventar CPF para estrangeiros ou titulares ausentes.
- Taxa/financeiro de Josiane, classificação de Simão, exclusão documental de Viviane e sobreposição Rafael/Narciso permanecem sujeitos à conciliação anterior. A leitura financeira anterior de Josiane retornou 404; esta rodada consultou apenas o statement, não revalidou seu financeiro.

Nenhuma importação real, pagamento, alteração histórica ou publicação realizada. Testes de regras de apresentação são isolados; consulta ao App e reprodução da tela são reais.