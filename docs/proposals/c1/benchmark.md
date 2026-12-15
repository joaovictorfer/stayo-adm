# C1.1 · Job real com persistência isolada

**CONFIRMADO em isolamento em 15/12/2026.** Na janela de dezembro de 2026 a fevereiro de 2027, a C1 ativa processou 19 das 21 fichas elegíveis e omitiu IMP-00015 e IMP-00023 nas duas rodadas. A conferência após cada rodada encontrou 83 reservas com 83 chaves Central distintas. Nenhum dado deste ensaio provém de uma reserva real.

## Método reproduzível

O [executor](../../../tests/sql/c1-job.mjs) usa a [instância temporária](../../../tests/sql/c1.mjs) e o [cenário sintético](../../../tests/sql/c1-fixture.sql). A [ponte de teste](../../../tests/sql/c1-job-bridge.mjs) carrega o mesmo POST de sincronização e a lógica de negócio de cada versão. A referência é a [main e1018490](https://github.com/joaovictorfer/stayo-adm/commit/e10184905c807ee7f941e59423ba8c401e231cc9) lida com Git local. O teste da C1 usa os arquivos da revisão em exame.

- Com Node 24, as dependências instaladas, o objeto Git da main disponível e os binários do PostgreSQL 17 no PATH, executar `node tests/sql/c1-job.mjs` sob usuário sem privilégios de sistema. Cada execução cria três instâncias descartáveis independentes, uma por variante. O executor confere o diretório de dados e o endereço local antes de montar o cenário.
- O relógio da rota simula 15/12/2026 em São Paulo. O PostgreSQL usa o relógio da máquina. Os cinco IDs de limpeza são criados pelo gatilho em datas futuras e preservados quando a massa recebe as datas de referência. As duas reservas históricas de novembro devem estar no passado quando o ensaio for executado.
- A autenticação do cron recebe uma credencial aleatória local. A primeira tentativa sem credencial exige 401 e zero chamadas de banco e Core. O aplicativo usa o SDK Supabase. Um transporte local converte o subconjunto de requisições PostgREST em SQL parametrizado com transação por chamada e o papel correspondente. O Core simulado fornece listas, demonstrativos e recebíveis. Nenhuma chamada HTTP sai do processo.
- As leituras de conferência são posteriores aos commits. As medições abaixo usam três execuções completas por variante, com duas rodadas em cada instância. O primeiro ciclo inclui novas reservas. O segundo repete o mesmo conteúdo.

## Prova da persistência

**CONFIRMADO no cenário sintético.** As 22 fichas vinculadas incluem IMP-00007, prospecto com classificação operacional `nao_classificado`. IMP-00024 está em implantação e sem vínculo. A lista de UUIDs consultados no Core simulado exclui ambas. O teste compara também as linhas completas dessas duas fichas e exige zero reservas para elas.

| Ficha inicial | Reservas nov/26 | dez/26 | jan/27 | Limpezas dez/26 | jan/27 | Despesas do proprietário nov/26 |
|---|---:|---:|---:|---:|---:|---:|
| IMP-00015 | 1 | 2 | 0 | 1 | 1 | 1 |
| IMP-00023 | 1 | 1 | 2 | 1 | 2 | 1 |

Cada ficha livre parte de uma reserva histórica de novembro e outra em dezembro. Em cada uma das 19, o teste verifica chave Central, imóvel, data e bruto nas três competências da janela. A primeira rodada cria 38 reservas e atualiza 19. A segunda cria zero e atualiza 57, repetindo os mesmos IDs. O histórico de novembro conserva 19 linhas livres e duas do piloto. Os sete registros cruzados, as cinco tarefas, as duas despesas e dois ajustes manuais, um no piloto e outro em ficha livre, permanecem íntegros. O teste confere também a ausência de limpezas duplicadas e de divergências entre tarefa, reserva e data.

**CONFIRMADO com falha injetada.** Uma restrição temporária no banco de teste recusa a atualização de fevereiro da TEST-8 com SQLSTATE 23514. A leitura posterior mostra os novos valores nas outras 18 fichas e o valor anterior na TEST-8. O resultado indica 18 completas, uma parcial, duas omitidas, uma falha de escrita e nenhuma de autorização ou leitura. A repetição após retirar a falha completa a atualização pendente.

**CONFIRMADO com baixa invisível para operations.** Fora da medição de tempo, uma baixa sintética na TEST-6 em janeiro fica invisível pela política de repasses do recorte de migrations. A mesma rotina mensal com o papel `operations` altera o bruto de 20.601 para 21.601 centavos na main. Nas duas variantes C1 o PostgreSQL retorna PT409, a rotina classifica o registro como protegido e o bruto permanece em 20.601. A consulta das baixas segue retornando zero linhas para esse papel.

**CONFIRMADO na retomada sintética.** Desativar o controle deixa a retomada pendente. O banco recusa a liberação com os vínculos anteriores. O POST continua omitindo as duas fichas. O cenário então simula a reconciliação em uma única transação dentro da instância descartável e exige uma liberação explícita. Após o POST de retomada, as 21 fichas voltam ao processamento. A releitura preserva os sete IDs de reserva, as cinco tarefas, os dois registros de despesa, os ajustes e os históricos. Nenhuma reserva nova ou removida, baixa ou solicitação no piloto. Escritas idempotentes continuam possíveis, sem diferença nos valores conferidos. O bloqueio de acesso externo permanece ativo. A prova de acesso por contas e links preexistentes pertence à suíte complementar `tests/sql/c1.mjs`.

## Comparação de custo

**CONFIRMADO em PostgreSQL 17.6 local.** Durações em milissegundos do POST autenticado. Cada chamada de banco abaixo é uma requisição do SDK, inclusive escritas e leituras do estado. Os valores excluem comandos internos dos gatilhos, abertura e encerramento de transações, preparação do processo e leituras de auditoria.

| Variante | Fichas completas | Chamadas de banco por rodada | Destas, escopo | Destas, escritas | Core simulado | Rodada 1, mediana | Rodada 2, mediana |
|---|---:|---:|---:|---:|---:|---:|---:|
| Main | 21 | 315 | 0 | 62 | 145 | 237,7 | 161,5 |
| C1 instalada e desligada | 21 | 378 | 63 | 62 | 145 | 197,7 | 183,1 |
| C1 ativa | 19 | 344 | 58 | 57 | 133 | 203,4 | 214,3 |

| Variante | Três amostras da rodada 1 em ms | Três amostras da rodada 2 em ms | Escrita livre sob disputa, mediana em ms |
|---|---|---|---:|
| Main | 396,9 / 166,6 / 237,7 | 123,0 / 161,5 / 194,5 | 1,0 |
| Desligada | 180,3 / 197,7 / 232,1 | 159,1 / 183,1 / 214,9 | 60,8 |
| Ativa | 203,4 / 217,4 / 190,5 | 196,7 / 214,3 / 217,8 | 59,1 |

Uma sessão separada segura o bloqueio exclusivo da linha de controle por pelo menos 50 ms. Outra tenta atualizar uma reserva livre. A consulta `pg_blocking_pids` encontrou um bloqueador nas duas variantes C1 e zero na main, onde não existe a linha de controle. Esse ensaio força a concorrência e mede a espera do escritor separadamente do tempo do POST. A instalação desligada já acrescenta 20% de chamadas de banco à main. A versão ativa acrescenta 29 chamadas no total, mesmo processando duas fichas a menos.

**INFERIDO.** A latência entre aplicação e banco pode aumentar o custo das consultas por escrita. Enquanto uma transição de estado está em curso, uma ficha livre também pode aguardar. Medir em homologação compatível antes de autorizar o corte.

**NÃO VERIFICADO.** A ponte não reproduz o servidor PostgREST, rede, agendador, papéis gerenciados ou carga concorrente reais. A amostra local não estima capacidade produtiva nem comprova a presença de uma baixa invisível na operação real. O cenário de reconciliação preserva a origem histórica dos ajustes. A destinação contábil dos ajustes e das despesas exige revisão própria antes da retomada real.
