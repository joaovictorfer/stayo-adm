# C1.2 · Sincronização com persistência e nova suspensão

**CONFIRMADO em PostgreSQL 17.6 isolado, 15/12/2026.** Com o controle ativo, 19 fichas completaram sete ciclos consecutivos e duas ficaram retidas. O handler fez 306 chamadas de banco por ciclo, 38 a menos que na C1.1. Após a retomada sintética, a segunda escrita de dezembro na IMP-00023 falhou. A resposta contabilizou a primeira escrita dessa ficha. A nova suspensão conteve somente as duas fichas reconciliadas e as outras 19 continuaram operando.

## Método reproduzível

**CONFIRMADO.** Executar `node tests/sql/c1-job.mjs` como usuário sem privilégios de sistema, com Node 24, dependências do lockfile, binários PostgreSQL 17.6 e pgcrypto no PATH. A comparação exige os objetos Git da [main e1018490](https://github.com/joaovictorfer/stayo-adm/commit/e10184905c807ee7f941e59423ba8c401e231cc9) e da [C1.1 fafa23cb](https://github.com/joaovictorfer/stayo-adm/commit/fafa23cb5a7847589a2e9fbc56c6f6380e488759). Para testar só o ciclo com incidentes, usar `node tests/sql/c1-job.mjs C1.2-on`.

- O [executor](../../../tests/sql/c1-job.mjs) cria cinco [instâncias temporárias](../../../tests/sql/c1.mjs), cada uma com uma cópia da mesma [massa sintética](../../../tests/sql/c1-fixture.sql). A main usa o esquema anterior. Cada variante da C1 usa a proposta SQL da respectiva versão. O teste confere o diretório e o endereço de loopback antes de criar a massa.
- A [ponte](../../../tests/sql/c1-job-bridge.mjs) carrega o POST de sincronização, o transporte HTTP e os módulos de negócio de cada versão. O Core simulado atende o transporte em memória. A lista segue o contrato do Guia, com metadados v1, ordenação decrescente e página terminal com limite 100, contagem, `has_more=false` e cursor nulo. A massa cabe em uma página por imóvel. A validação de múltiplas páginas fica nos testes unitários.
- A chamada sem credencial deve devolver HTTP 401 antes de qualquer acesso a dados. A chamada autenticada usa um segredo aleatório de teste. O SDK Supabase monta as requisições. Uma ponte traduz o subconjunto utilizado de PostgREST para SQL parametrizado com papel de serviço ou de operador, uma transação por chamada, contagem exata quando solicitada e timestamps com microssegundos. O ensaio não envia requisições externas.
- A rota simula 15/12/2026 no fuso de São Paulo. O banco usa o relógio local. O gatilho cria as cinco tarefas em datas futuras e o teste fixa as datas de referência. O ensaio pressupõe novembro de 2026 encerrado. O intervalo do POST abrange dezembro de 2026 a fevereiro de 2027.
- Cada variante executa um ciclo inicial, três repetições sem atraso e três com espera de 2 ms por requisição ao SDK e ao Core simulado. Os tempos abaixo são do POST autenticado. Não incluem preparação, leitura Git, compilação ou conferências posteriores. O número de chamadas de banco inclui as requisições do SDK. Os comandos internos de gatilhos e de controle de transação não são contabilizados separadamente.

## Persistência e diferenças financeiras

**CONFIRMADO nas cinco variantes.** Das 22 fichas vinculadas, 21 estavam em operação. A IMP-00007 permaneceu como prospecto `nao_classificado`. A IMP-00024 permaneceu sem vínculo. Nenhuma das duas foi consultada no Core ou recebeu reserva. Cada ciclo terminou com 83 IDs distintos de reserva Central, sem duplicação de tarefas nem divergência de ficha ou vencimento entre elas e as reservas.

| Ficha inicial | Reservas nov/26 | dez/26 | jan/27 | Limpezas dez/26 | jan/27 | Despesas do proprietário nov/26 |
|---|---:|---:|---:|---:|---:|---:|
| IMP-00015 | 1 | 2 | 0 | 1 | 1 | 1 |
| IMP-00023 | 1 | 1 | 2 | 1 | 2 | 1 |

**CONFIRMADO.** Na C1 ativa, o primeiro ciclo criou 38 reservas e atualizou 19 nas fichas livres. Os seis ciclos seguintes atualizaram 57 por ciclo sem inserções nem exclusões. Foram preservados os IDs, o histórico de novembro, os dois ajustes manuais, as sete reservas do piloto, as cinco tarefas e as duas despesas. Em cada ciclo, a saída C1.2 foi comparada às gravações confirmadas por transação e às linhas relidas no banco, agrupadas por código de ficha.

| Verificação nos ciclos regulares | Total sintético em centavos | Diferença entre variantes |
|---|---:|---:|
| Bruto das 57 reservas livres na janela | 1.247.073 | 0 |
| Bruto das sete reservas do piloto em todo o histórico | 370.000 | 0 |
| Despesas do piloto | 200 | 0 |

**CONFIRMADO em ensaios de falha separados das medições.**

| Ensaio | Resultado persistido |
|---|---|
| Baixa invisível para `operations` na TEST-6 | Em janeiro, a main deixou o operador alterar o bruto de 20.601 para 21.601 centavos. As quatro variantes C1 devolveram PT409 e mantiveram 20.601. A leitura de baixas pelo operador permaneceu vazia. |
| Contagem de reservas contraditória na TEST-2 | Uma falha de leitura, 18 completas, uma falha e duas retidas. Nenhuma exclusão. A reserva inspecionada, seu ajuste e sua tarefa ficaram intactos. |
| Cancelamento com tarefa e ajuste na TEST-2 | Uma pendência para revisão, sem exclusão da reserva ou alteração dos vínculos. |
| HTTP 404 somente no recebível da TEST-2 | Uma atualização de revisão marcou a inconsistência. A reserva manteve o ID, o valor ajustado de 70.000 centavos e as dependências. Na resposta válida seguinte a pendência deixou de existir. |
| Transferência de competência na TEST-4 | Dezembro para janeiro e retorno. Em cada direção a mesma reserva recebeu uma escrita e a tarefa manteve seu ID e acompanhou o vencimento. |
| Recusa de escrita em fevereiro na TEST-8 | A alteração de 1.000 centavos persistiu em 18 fichas livres. O banco recusou uma atualização com SQLSTATE 23514. A TEST-8 ficou parcial com 20.802 centavos preservados. O ciclo posterior completou o ajuste pendente. |

## Primeiro ciclo depois da retomada

**CONFIRMADO na C1.2.** A reconciliação só foi simulada na instância descartável com o controle ativo. A desativação conservou as duas fichas bloqueadas e o POST processou 19. Uma aprovação separada liberou a operação após validação do estado reconciliado. A retenção externa permaneceu ligada.

1. O primeiro POST da retomada tentou duas atualizações de dezembro na IMP-00023. A primeira confirmou uma escrita idempotente. O PostgreSQL recusou a segunda por restrição sintética que impedia um acréscimo de 900 centavos.
2. O resumo marcou 20 fichas completas, uma parcial e uma falha de escrita. Os 60 registros atualizados coincidiram com os commits. A IMP-00023 informou exatamente uma atualização. Uma competência da TEST-6 já estava liquidada e não recebeu nova gravação.
3. A nova suspensão usou uma versão conferida após o incidente. A auditoria registrou ativação, desativação, retomada e nova suspensão nessa ordem. Os dois vínculos permaneceram nas identidades oficiais sintéticas. A retenção externa foi preservada.
4. Depois de retirar a restrição de teste, o próximo POST omitiu as duas fichas e completou as outras 19. A leitura confirmou sete reservas, cinco tarefas, duas despesas, ajustes e histórico preservados. Nenhuma baixa, solicitação ou abertura de acesso no piloto.

A transição é detalhada no [plano de retomada](restauracao.md). Os cenários com contas e links preexistentes integram a [suíte de privacidade](privacidade.md).

## Comparação de custo

**CONFIRMADO em execução conjunta.** Durações em milissegundos. A coluna inicial contém uma amostra. As outras duas colunas de execução mostram a mediana de três ciclos por condição. A disputa de escrita foi medida separadamente, com uma amostra por variante.

| Variante | Completas | Banco | Escopo | Escritas | Core | Inicial | Sem atraso | Atraso de 2 ms | Escrita em disputa |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Main | 21 | 315 | 0 | 62 | 145 | 224,7 | 171,3 | 972,1 | 0,8 |
| C1.1 desligada | 21 | 378 | 63 | 62 | 145 | 206,7 | 165,1 | 1.195,8 | 59,1 |
| C1.1 ativa | 19 | 344 | 58 | 57 | 133 | 284,2 | 236,4 | 1.291,6 | 64,4 |
| C1.2 desligada | 21 | 336 | 63 | 62 | 145 | 257,8 | 206,6 | 891,1 | 51,9 |
| C1.2 ativa | 19 | 306 | 58 | 57 | 133 | 518,8 | 349,5 | 998,0 | 57,3 |

**CONFIRMADO.** A condição de repasse passou de três leituras para uma por ficha em cada POST. A redução foi de 42 chamadas com o controle desligado e 38 com o controle ativo. A C1.2 conservou a leitura inicial de escopo e uma por escrita. Reservas, baixas e tarefas continuam sendo relidas a cada competência e passaram a ser consultadas em paralelo. Uma sessão segurou a linha de controle por pelo menos 50 ms. A consulta `pg_blocking_pids` encontrou um bloqueador para a escrita livre em todas as variantes C1 e zero na main.

**CONFIRMADO.** Na rodada conjunta, as medianas sem atraso subiram em relação à C1.1 e as com atraso diminuíram. Uma nova execução da C1.2 após incluir a verificação de commits por ficha manteve as contagens e mostrou variação. As medianas sem atraso foram 169,2 ms desligada e 195,1 ms ativa. Com atraso foram 841,1 e 815,6 ms.

**INFERIDO.** A menor quantidade de chamadas e a concorrência das leituras podem reduzir o custo quando a rede impõe latência. Um corte ainda pode fazer uma ficha livre esperar pelo lock.

**NÃO VERIFICADO.** A bancada não reproduz PostgREST completo, disponibilidade do pool, carga produtiva, custos reais das contagens exatas, políticas instaladas ou latência de rede. Não há garantia de ganho de desempenho em produção. A simulação conserva a origem histórica dos ajustes e despesas. A destinação contábil e a retomada reais permanecem **BLOQUEADAS**.
