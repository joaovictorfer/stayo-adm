# C1.3 · Integridade das reservas

**CONFIRMADO no código.** A versão `fafa23cb` aceitava lista de reservas com contagem incompatível, descartava o registro local quando faltava recebível e podia perder o total de gravações se a leitura do escopo falhasse no meio de um mês. A C1.2 separa lista, verificação operacional, leitura financeira e persistência. O servidor de produção e as credenciais da integração não participaram dos testes.

## Contrato utilizado

**CONFIRMADO no GitHub.** O [cliente do Admin](../../../src/lib/stayo-central/contracts.ts) utiliza o domínio do Guia e o caminho `/api/v1/admin/reservations`. A referência para a preparação foi [stayoapp em bc609614](https://github.com/joaovictorfer/stayoapp/tree/bc609614819efb3a243b2d47319859ebd87ae792), com identidade distinta de STAYO.APP.

| Origem revisada | Regra observada |
|---|---|
| [Listagem](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/routes/api.v1.admin.reservations.ts) e [consulta](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/server/api-v1/admin.server.ts) | GET com escopo admin:read. Filtra por UUID, exclui bloqueios por padrão, consulta limite mais um e ordena por data de atualização e UUID decrescentes. O Admin lê todas as competências da ficha para reconhecer transferências de mês. |
| [Paginação](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/lib/api-v1/pagination.ts) | O campo count representa o tamanho da página. O cursor é a codificação base64url sem preenchimento de `updated_at|id` do último item. Uma página com continuação precisa estar cheia. |
| [Projeção](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/lib/api-v1/serializers.ts) e [tipos](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/integrations/supabase/types.ts) | A situação é a de reservations. Os estados conhecidos são confirmed, pending, in_progress, finished e cancelled. O Admin exige os campos usados na gravação e na reconciliação, mesmo quando aceitam null. |
| [Detalhe](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/routes/api.v1.admin.reservations.$id.ts) e [envelope](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/lib/api-v1/core.ts) | O detalhe devolve 404 `not_found` quando a reserva fica fora da projeção administrativa. O [cliente](../../../src/lib/stayo-central/http.server.ts) confere caminho, versão v1 e coincidência do `request_id` entre cabeçalho e corpo. |

### Limite da evidência de ausência

**CONFIRMADO no GitHub em 15/12/2026.** Em [admin.server.ts](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/server/api-v1/admin.server.ts), `listAdminReservations` admite `finance_excluded` nulo ou falso. Quando o campo é verdadeiro, `getAdminReservation` e `getAdminReservationStatement` devolvem `null`. Tanto o detalhe quanto o [demonstrativo](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/server/api-v1/admin-http.server.ts) respondem com o mesmo 404 usado para uma chave inexistente. Uma reserva confirmada pode continuar no Core e desaparecer das três consultas. Esse 404 comprova somente ausência na projeção. Não comprova exclusão física, cancelamento, disponibilidade da noite ou o motivo da omissão.

**CONFIRMADO em isolamento.** A C1.3 conserva os critérios da C1.2. O contador `removed` registra a retirada da cópia de repasse local sem proteção após conferência da lista completa e do detalhe. O Admin não envia comando de exclusão ao Core. Uma resposta 404 do recebível tem tratamento separado. A sincronização de repasses não serve para atestar a ocupação ou a necessidade de limpeza.

**NÃO VERIFICADO.** A versão publicada e a existência de reservas reais com esse filtro no piloto dependem de evidência operacional independente. O contrato administrativo isolado não permite quantificar as exclusões financeiras.

## Matriz de decisão

**CONFIRMADO em isolamento, salvo indicação explícita.**

| Entrada ou disputa | Resultado esperado e testado | Teste |
|---|---|---|
| Count, limite, HTTP parcial, cursor ausente, inválido, repetido ou após a última página, página vazia contraditória, ordem divergente inclusive em microssegundos | Interrompe a lista inteira antes de reconciliar qualquer mês da ficha. Há limite de 20 páginas de até 100 itens e nenhuma aceitação de truncamento. | [Contrato](../../../src/lib/stayo-central/sync-integrity.test.ts) e [limite](../../../src/lib/stayo-central/sync-support.test.ts) |
| UUID ausente, duplicado, imóvel divergente, datas ou campos obrigatórios inválidos | Recusa o conjunto. A filtragem não converte dados inválidos em ausência. | Contrato |
| Timeout ou falha de integração durante a listagem | Descarta páginas anteriores. Demais imóveis seguem no lote. | Contrato e [job](../../../src/lib/stayo-central/sync-c1.test.ts) |
| Recebível 404 com reserva presente | Mantém o ID, os valores, os vínculos e as pendências. Registra inconsistent na linha editável para tornar o saldo preliminar. Se não existir cópia local, registra a pendência no resultado sem inventar recebível ou incluir valores. | [Reimportação](../../../src/lib/stayo-central/sync-reimport.test.ts) |
| Recebível malformado ou pertencente a outra reserva, informação incompleta ou falha no modo fresh | Preserva o valor desconhecido e os ajustes. Uma fonte válida ainda pode atualizar seus próprios campos. A identificação exige o conjunto completo. | Reimportação |
| Reserva em outro mês | A origem conserva o ID. O destino reaproveita a mesma linha. Se o destino não estiver no lote, o resultado pede revisão. | Job |
| Cancelamento, bloqueio ou ausência na projeção | Exige lista completa e nova consulta por chave. Só admite remoção local sem proteção ou dependências. Detalhe inconclusivo, divergente ou indisponível mantém a linha. Um 404 genérico não serve como evidência. | Contrato, job e reimportação |
| Reserva confirmada com `finance_excluded = true` | No modo fresh, a lista omite a reserva. Para a cópia livre, o detalhe administrativo retorna 404 validado e a cópia sai do repasse. Limpeza pendente e ajuste manual preservam a cópia e pedem revisão. A competência com baixa permanece intacta. | [Quatro casos sintéticos com o cliente HTTP real e transporte simulado](../../../src/lib/stayo-central/sync-reimport.test.ts) |
| Tarefa vinculada, ajuste ou baixa | Veto à remoção. Uma baixa preserva a competência, inclusive se não for visível ao operador. Uma tarefa aberta não impede atualização legítima da mesma reserva. A barreira final é a [proposta SQL](containment.sql). | Reimportação e [integração](../../../tests/sql/c1-job.mjs) |
| Falha de gravação ou perda do escopo após a primeira escrita | Informa o que já foi confirmado. Interrompe a ficha na perda de escopo. Falha sem persistência não integra o grupo das parciais. | Job e integração |

**CONFIRMADO na C1.3.** O recorte abaixo executou 22 testes em três arquivos. Os 82 demais foram excluídos pelo filtro. A seleção verifica o contrato 404, a proteção na última escrita, a leitura do detalhe e os quatro casos de exclusão financeira.

```sh
node_modules/.bin/vitest run src/lib/stayo-central/sync-reimport.test.ts src/lib/stayo-central/sync-integrity.test.ts src/lib/stayo-central/sync-c1.test.ts -t 'finance_excluded|404|detalhe|reconsulta o escopo|veto do trigger' --maxWorkers=1
```

## Contadores e limites

**CONFIRMADO.** `projectResults` apresenta código administrativo e o resultado de cada ficha. `completed` significa processamento concluído, `partial` registra gravações com interrupção ou falha, `failed` indica falha sem escrita confirmada, `protected` sinaliza proteção e `review` indica revisão pendente. O campo `ok` da chamada manual representa a admissibilidade da ficha. A classificação do trabalho depende de `outcome` e dos contadores.

O total de mutações confirmadas é a soma de `imported`, `updated`, `removed`, `identityUpdates` e `reviewUpdates`. Atualizar uma linha já idêntica conta como gravação. `pendingReview` conta ocorrências, inclusive sem alteração local. Os resumos do cron omitem os dados pessoais, códigos de reserva e mensagens do provedor. A modalidade contratual é lida uma vez por ficha na chamada. O histórico local é consultado com contagem exata a cada mês e o escopo é relido antes de cada escrita. Os testes de contrato e de regras podem ser reproduzidos por `bunx vitest run src/lib/stayo-central --maxWorkers=2`.

**NÃO VERIFICADO.** O conjunto paginado do Core não oferece isolamento de snapshot entre requisições. A chamada de detalhe reduz o risco de exclusão quando a reserva mudou durante a consulta. A integração não pode tornar atômica uma leitura no Core com uma escrita no Admin. Também não é possível confirmar pelo cliente um commit cuja resposta tenha se perdido na rede. Para uma execução com comunicação ambígua, conferir a persistência por chave antes de repetir o processamento.

**BLOQUEADO para produção.** Antes de qualquer liberação, verificar a versão servida pelo Guia, visibilidade das linhas, gatilhos de versão, proteção dos históricos e impactos de relatórios em aberto. Uma reserva retida por tarefa, ajuste ou publicação exige revisão da validade financeira antes do fechamento. Uma pendência no resumo do job não altera o histórico financeiro liquidado e não substitui a revisão gerencial.
