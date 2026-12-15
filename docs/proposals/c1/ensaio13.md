# C1.3 · Instalação e corte em uma transação de laboratório

**CONFIRMADO em PostgreSQL 17.6 descartável, 15/12/2026.** O ensaio efetivou a instalação e a retenção das duas fichas no mesmo commit local. Uma segunda sessão não enxergou o estado desligado. O banco recusou as gravações administrativas e de serviço enfileiradas sobre o par quando o commit terminou.

**BLOQUEADO para aplicação real.** Houve dois contraexemplos durante falhas deliberadas de admissão. Uma escrita enfileirada prosseguiu no esquema anterior após rollback. Uma leitura anônima da antiga função de cobrança, iniciada antes do commit, ainda devolveu um marcador sintético depois dele. A chamada seguinte recebeu `42501`. Um lock transacional protege o corte, mas não cancela requisições em curso nem distingue versões de quem chama. Abrir a janela exige comprovar isolamento e drenagem antes do primeiro ato no banco.

## Reprodução e limites do artefato

**CONFIRMADO.** Na raiz do checkout, com dependências locais, o objeto Git da main `e10184905c807ee7f941e59423ba8c401e231cc9`, PostgreSQL 17.6 e pgcrypto no PATH, executar como usuário sem privilégios de root.

```sh
node tests/sql/c1-cutover13.mjs
```

O [ensaio](../../../tests/sql/c1-cutover13.mjs) cria uma instância local descartável em loopback e ignora conexões externas. Usa dados e respostas do Core sintéticos. Os dois handlers de job são carregados do Git e do checkout. O transporte do cliente Supabase é substituído pelo [adaptador local](../../../tests/sql/c1-job-bridge.mjs) que executa as gravações reais no PostgreSQL de teste. O ensaio não instala a proposta de importação.

O teste verifica os SHA-256 do [inventário](preflight-catalog13.sql), do [verificador](release-check.sql) e da [proposta de instalação](containment.sql). Mantém o conteúdo do SQL em memória, removendo somente o `BEGIN;` e o `COMMIT;` externos. O driver passa a controlar uma única transação, que inclui os locks antes da instalação, a conferência do catálogo e a ativação antes do commit. O arquivo original, executado sozinho, instala a contenção **inativa**. O ensaio não gera um arquivo para aplicação em outro destino.

## Sequência comprovada no ensaio

**CONFIRMADO em isolamento.**

1. A sessão inicial verificou a ausência do esquema C1 e de qualquer função pública de importação 1A. Registrou os blocos C13.2 e C13.3 para comparação do catálogo. Antes de instalar, uma consulta em transação separada de leitura projetou a versão de aprovação sintética. O teste extrai os corpos conferidos de alvos, imóveis e derivados, representa o estado inicial conhecido e conserva a versão como texto JSON sem arredondar campos. A versão não foi obtida dentro da chamada de ativação.
2. Uma transação READ COMMITTED tentou obter em ordem estável locks ACCESS EXCLUSIVE NOWAIT nas 39 relações do inventário. São 32 tabelas do perímetro, seis auxiliares e `storage.objects`. O escopo temporário inclui leituras e gravações de **todos** os imóveis nessas tabelas, inclusive consultas de perfis e metadados de outros buckets. Em caso de conflito, a tentativa termina sem aguardar o escritor.
3. Dentro da transação, o corpo da proposta criou o estado inicial desligado. A sessão externa confirmou que o esquema continuava invisível. O verificador exigiu catálogo válido e a premissa separada de ausência da importação 1A. Uma divergência encerrou a tentativa com rollback.
4. A ativação local usou a versão anterior, uma justificativa sintética e a conferência original das condições de transição. Antes do commit foram verificadas as duas fichas, a retenção operacional e externa, a continuidade, o evento único de auditoria com a versão fornecida e o catálogo. O sucesso tornou a C1 visível já ativa.
5. Após o commit, os testes compararam os registros persistidos, a retenção do par, as respostas das chamadas em curso e o comportamento de ambos os jobs. Uma falha na função de escopo e a recuperação foram exercitadas sem desligar os gatilhos.

## Resultados das falhas induzidas

**CONFIRMADO em isolamento.** O bloco C13.4 identificou o escritor e as esperas. O teste conferiu também contagens de sessões distintas aguardando locks nas tabelas relevantes. Nenhum texto de sessão, token, documento ou identificador de hóspede integra a evidência.

| Evento sintético | Resultado observado |
|---|---|
| Transação já alterando uma despesa | A aquisição imediata falhou com `55P03`. Após o escritor confirmar uma nova versão física sem mudar o valor, reaproveitar a aprovação anterior falhou com `40001`. O catálogo anterior foi preservado. |
| RPC ausente antes do commit | Retirada simulada do nome `c1_review_scope`. O verificador vetou o corte e houve rollback. As estruturas comparadas nos blocos C13.2 e C13.3 voltaram ao estado anterior. |
| Escrita admitida por engano durante essa falha | A atualização sem mudança de valor aguardou, foi efetivada no esquema anterior após o rollback e mudou a versão física. Foi necessária nova conferência. |
| Corte válido, quatro esperas observadas | Cliente administrativo e serviço com BYPASSRLS tentaram atualizar pela chave global de reserva. As duas operações falharam com `42501`. Também aguardaram a leitura pública legada e o job anterior. |
| RPC anônima em voo | O marcador booleano do documento sintético continuou acessível à execução já iniciada. Nova chamada foi recusada com `42501`. A existência dessa janela invalida o uso somente da barreira do banco. |
| Job da main admitido em teste | HTTP 200, `ok=false`, `partial=true`, 21 fichas percorridas, cinco tentativas negadas no par e 57 gravações nas outras 19. Os sete registros do piloto ficaram íntegros. |
| RPC de escopo indisponível após o commit | O catálogo reprovou. O novo job retornou HTTP 503 com status `unavailable`, nenhuma chamada ao Core e nenhuma escrita. A tentativa de gravação de serviço no par ainda recebeu `42501`. |
| Recuperação preservando os bloqueios | Restaurado o nome original da função no laboratório, o catálogo passou. O job novo concluiu 19 fichas e ignorou duas. Foram conferidas 57 gravações, os mesmos IDs, sete reservas, cinco limpezas e duas despesas, os ajustes e a continuidade. A revisão da C1 permaneceu 1. |

**CONFIRMADO somente nessa execução.** O trecho medido depois da aquisição dos locks e antes da confirmação levou 143 ms na última rodada com quatro esperas e verificação das nove políticas (168 ms no ensaio anterior). Inclui esperas artificiais do ensaio. Não mede o tempo da janela, o custo do commit nem a duração real da pausa. O carregador CommonJS emitiu aviso sobre `replaceRouteChunk`, sem interromper os handlers.

## Condições para uma eventual janela

**INFERIDO a partir dos ensaios.** Exigir isolamento externo de todas as entradas incompatíveis e drenagem de chamadas já iniciadas, inclusive RPC direta, agendador, clientes antigos e serviços privilegiados. Uma requisição já recebida pelo servidor pode ainda nem ter iniciado sua transação SQL. Uma fila nova durante a janela exige continuar isolado e investigar o que escapou. O teste reproduz deliberadamente essa violação. Não é um modelo de autorização para tolerá-la.

**BLOQUEADO.** Em caso de rollback, preservar o isolamento, conferir o catálogo anterior e eventuais operações que tenham prosseguido. Invalidar a aprovação se mudou o estado conferido. Após um commit com falha de contrato, preservar as retenções e manter indisponíveis as entradas afetadas até recuperar o componente correto e reconferir catálogo e versões. Uma execução antiga ainda pode operar nos demais imóveis. Trocar apenas o servidor ou apenas o SQL deixa riscos pendentes.

**NÃO VERIFICADO em produção.** Privilégios e locks nas 39 relações, capacidade de manter a mesma sessão durante o corte, disponibilidade de bloqueio e drenagem independentes por rota, cache real do PostgREST, consumidores externos, tempo de pausa e efeito sobre outros serviços. O método transacional deve ser empacotado e revisado separadamente antes de qualquer autorização. A demonstração não autoriza executar a proposta isolada, adaptar SQL no painel, pausar a plataforma ou iniciar a reconciliação.

## Admissão HTTP e falha de metadados

**CONFIRMADO em isolamento.** [Teste de admissão](../../../tests/sql/c1-admission13.mjs) em um único servidor HTTP Node 24 em 127.0.0.1, porta efêmera, PostgreSQL 17.6 local e clientes do job real com Core sintético. O controlador local seleciona versão antiga, fechada ou nova. Usa identidade de teste própria por geração. Cabeçalhos declarados pelo cliente não podem selecionar a versão. Contabiliza o trabalho no servidor até resolver cada operação, independentemente da conexão do cliente. Uma resposta de geração anterior ainda em poder desse servidor foi retida com 503. A barreira não pode recolher bytes que já saíram.

- O fechamento detectou duas operações pendentes mesmo após a desconexão do cliente. O handler da main ainda tentou 62 gravações. Todas foram recusadas por transações READ ONLY **do ensaio**, sem tocar o piloto. Essa salvaguarda de laboratório não existe automaticamente na main.
- Com a admissão fechada, chamadas de job, REST, RPC e Storage dirigidas a esse ingresso receberam 503. O estado instalado e inativo não passou na promoção. Não houve promoção por header de versão ou alegação de papel.
- Cache desatualizado simulado com PGRST202 gerou 503 e novo fechamento sem chamada ao Core ou escrita. Com o contrato recuperado, o handler compatível processou 19 fichas, reteve duas, confirmou 57 gravações nas demais e preservou 7/5/2. Este teste exercita a instalação inativa **sob isolamento**. O teste de corte exercita a alternativa transacional. Não simularam a plataforma inteira como um único sistema.

**NÃO VERIFICADO.** Não foi encontrado no painel consultado um controle equivalente de entrada para cada origem, com recusa de conexões novas e drenagem das admitidas. O painel mostra opção de visibilidade e de cancelar a publicação. A [documentação de publicação](https://docs.lovable.dev/features/publish) descreve retirada da aplicação do ar. A [documentação de Cloud](https://docs.lovable.dev/features/cloud) distingue os serviços de backend. Não há prova de que retirar o site também cubra chamadas diretas a API, banco, cron, Storage e servidores antigos ou aguarde seu encerramento. Não executar essa opção como substituto da drenagem. Nada foi alterado no painel.

**BLOQUEADO.** Qualquer alternativa deve demonstrar controle de todas as origens, inclusive os dois domínios, o endereço do projeto usado pelo job, prévias com acesso a dados reais, PostgREST, Storage, processos agendados e clientes com sessão aberta. Uma barreira em um só domínio é insuficiente. Se necessária, a pausa mais ampla alcançaria os 31 cadastros, os 21 elegíveis e demais usuários e buckets durante o bloqueio de 39 relações. Depois do corte, a restrição de escrita operacional é seletiva. A indisponibilidade de cobranças públicas independe dessa seleção. Não existe medição de duração produtiva nem autorização para pausa.
