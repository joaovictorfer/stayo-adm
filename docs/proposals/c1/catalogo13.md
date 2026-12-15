# C1.3 · Conferência do catálogo antes da instalação

**BLOQUEADO** para aplicação no Stayo Adm, projeto `696b2125-0bf9-4538-8458-05d88fc5e8a2`. A [leitura real](evidencias13.md) complementa o [histórico da C1.1](evidencias.md). Ver a comparação ao fim desta página, especialmente a ausência de direitos de proprietário sobre Storage.

## O que conferir no banco anterior

**CONFIRMADO no GitHub.** O [preflight anterior](preflight-admin.sql) tem cinco blocos. Os três primeiros são de negócio. O quarto abrange sete rotinas e o quinto resume 32 tabelas e Storage. O [preflight de catálogo](preflight-catalog13.sql) complementa esses dois últimos sem retornar definições integrais, configurações livres, comandos de jobs, texto de sessões ou conteúdo financeiro. SHA-256 do arquivo `f0beee924dcf2920ad1bdc57a2bed9db314d6ed4a06f32e8ecf7ad47d2024f1f`.

**BLOQUEADO se faltar evidência.** Conferir nome e ID na interface autenticada do projeto, commit, hash do arquivo, hora inicial e final com fuso e versão do PostgreSQL. Usar somente os SELECTs versionados no editor do destino conferido, um bloco por vez. Registrar saídas sanitizadas e qualquer truncamento. O banco sozinho não atesta a identidade do projeto. A leitura por blocos não fixa uma fotografia transacional única. Revalidar imediatamente antes de qualquer decisão autorizada.

| Bloco | Leitura e condição de parada |
|---|---|
| C13.1 | Confirmar banco primário, estatísticas completas, três perfis, presença de `auth.uid()`, privilégios e eventuais ACLs padrão e gatilhos de DDL. A ausência de `c1` e das novas RPCs é esperada. Se houver colisão ou instalação parcial, interromper. `read_only` informa a configuração da sessão. As consultas não exigem gravação. |
| C13.2 | Exigir as oito assinaturas, sem sobrecarga inesperada. Conferir parâmetros nomeados, tipos, retorno, proprietário, `SECURITY DEFINER`, caminho de busca, SHA-256 do corpo e da definição, ACL direta e EXECUTE efetivo. Investigar qualquer divergência. O hash do corpo exclui declarações e privilégios. |
| C13.3 | Exigir as 39 relações, cada uma com `present` e `full_reader` verdadeiros. Revisar ACLs, RLS, FORCE RLS, nomes de políticas, filtros por hash, grants de coluna pelo hash da estrutura, índices parciais e de unicidade, constraints validadas, FKs de entrada e saída, triggers e views diretas. Conferir os privilégios do instalador separadamente se for outro papel, inclusive ownership para políticas de Storage, criação de schema, funções e gatilhos. |
| C13.4 | Repetir em sessões curtas para conferir transações de outros clientes, ociosas em transação, locks, espera e transações preparadas. Aguardar drenagem e esclarecer sessões opacas, atividade ou pendências antes da troca. Nenhuma sessão é encerrada pelo SELECT. |
| C13.5 | Somente com as duas relações do cron presentes e legíveis. Exigir visibilidade integral, identificar job pelo nome ou trecho de rota, conferir candidatos adicionais, status, periodicidade, resultados SQL de sete dias e execuções inacabadas. `path_mentioned` só indica referência textual. |
| C13.6 | Somente quando disponível a fila de pg_net com leitura integral. Verificar requisições ainda enfileiradas do caminho. Ausência da relação ou restrição de leitura significa estado desconhecido. |

**CONFIRMADO no desenho.** Os seis auxiliares adicionais são contas do portal, perfis de onboarding, equipe, dois cadastros de modelos de checklist e perfis administrativos. As tuplas de C13.3 seguem a ordem abaixo.

- Permissões por papel seguem SELECT, INSERT, UPDATE, DELETE e TRUNCATE. Em C13.1 os dois indicadores de cada papel representam superusuário e bypass de RLS.
- Políticas mostram comando, indicador permissivo, papéis e hash conjunto de USING e WITH CHECK. Verificar especialmente políticas restritivas e papéis com bypass.
- Índices mostram unicidade, validade, prontidão, presença de predicado e hash da definição. Confirmar os índices de vínculo e chave global de reserva com os DDLs revisados.
- Constraints mostram relação de origem, nome, tipo, destino, ações de atualização e exclusão, validação, possibilidade de adiamento, adiamento inicial e hash. Gatilhos não internos mostram estado, máscara de eventos, função, privilégio de definidor, proprietário e hashes do gatilho e da função.
- Dependências diretas de catálogo não cobrem todo SQL dinâmico ou referências textuais de funções. A ausência de dependências declaradas não dispensa revisão do código. Guardar versões integrais para restauração apenas sob controle restrito do responsável antes de qualquer futura janela. Hashes sozinhos não restauram objetos.

## Comparação com o histórico

**CONFIRMADO em PostgreSQL 17.6 isolado.** A referência de corpos em C13.2 deriva das migrations usadas no laboratório. Os seis MD5 históricos da C1.1 coincidem com o MD5 de `pg_get_functiondef` nessas seis rotinas. Isso não confirma o mesmo valor para `prosrc`. As duas demais não tinham definição conferida naquele registro.

| Assinatura em public | Referência | Efeito previsto | EXECUTE de service_role na C1.1 / laboratório anterior à instalação |
|---|---|---|---|
| owner_can_access_implementation(uuid) | 0008 | Substituir e impor retenção | Sim / Sim |
| owner_workspace_resolve(text) | 0098 | Substituir e interromper entrega por link antigo | Sim / Não |
| owner_workspace_for_account(uuid) | 0099 | Substituir e validar titularidade na origem | Sim / Não |
| owner_workspace_guest_document(text,uuid) | 0098 | Substituir e negar leitura | Sim / Não |
| public_stayo_charge(text) | 0075 | Substituir e retirar execução pública | Sim / Não |
| admin_payout_context(uuid,text) | 0087 | Substituir sob verificação de corpo | Não verificado / Não |
| admin_publish_owner_workspace(uuid,text,jsonb) | 0098 | Preservar corpo e restringir execução ao novo caminho | Não verificado / Não |
| has_admin_role(admin_role[]) | 0020 | Verificar dependência sem substituir | Sim / Sim |

**INFERIDO.** O recorte local não reproduz integralmente os privilégios do ambiente gerenciado. A diferença observada em quatro rotinas exige reconferência das ACLs e privilégios herdados no destino. Não há base para deduzir acesso a documentos ou necessidade de revogação geral.

## Job, limite da drenagem e pós-instalação

**CONFIRMADO no código.** O [handler da main e1018490](https://github.com/joaovictorfer/stayo-adm/blob/e1018490/src/routes/api/public/jobs/sync-reservations.ts) usa o contador de falhas para definir sucesso e parcial. O [handler da revisão d02fd6fb](https://github.com/joaovictorfer/stayo-adm/blob/d02fd6fb/src/routes/api/public/jobs/sync-reservations.ts) diferencia indisponibilidade e autorização, informa estado e total de ocorrências sem devolver o detalhe de cada erro. Os blobs Git respectivos são `6ee4be56a54128b1be9e548f2efedde423c27453` e `6752cad518b16fa92fb140bb3a7d3d255cf51d53`. O handler importa o motor de sincronização. Conferir também o artefato completo.

**NÃO VERIFICADO.** A versão realmente atendida depende do manifesto do deploy e das instâncias. Sucesso SQL, fila vazia e resposta HTTP 200 não comprovam conclusão de todas as fichas. Sem correlação verificável entre execução, requisição e resultado por ficha, não atribuir respostas HTTP ao job. Não disparar a rota. O monitor de locks não enxerga trabalho ainda fora do banco, requisições em voo, uploads ou abas já carregadas. O isolamento externo e a conferência do tráfego continuam obrigatórios.

**BLOQUEADO antes de instalar.** O [verificador de instalação](release-check.sql) e os blocos 2 e 3 do [monitor](monitor-admin.sql) são posteriores à instalação. Nessa condição futura, conferir os 96 gatilhos nas 32 relações, as nove políticas restritivas, os contratos de execução, o estado do controle, as operações pendentes e o histórico. O mero êxito de catálogo não libera escritores nem a importação de proprietários.

## Reprodução

**CONFIRMADO localmente.** Executar `node tests/sql/c1-catalog13.mjs` como usuário sem privilégios de sistema, com PostgreSQL 17.6 e pgcrypto acessíveis. O [teste](../../../tests/sql/c1-catalog13.mjs) cria cluster efêmero com base sintética anterior à instalação e executa os seis blocos em transações de leitura. Confere assinaturas, hashes, tabelas, leitor limitado por perfil, lock concorrente e sua retirada, colisão, alteração e ausência de função. O cron e a fila usam tabelas sintéticas sem extensões ativas ou tráfego. Nenhuma proposta de instalação ou importação é executada nesse teste.

## Resultado real de 15/12/2026

**CONFIRMADO no Admin.** [Fontes, horários e limites](evidencias13.md). C13.1 mostrou primário 17.6, estatísticas integrais, auth.uid presente, nenhum schema C1 ou colisão de RPC esperada. O W1 confirmou ausência de toda sobrecarga pública de import_owner_v1. A sessão tem CREATE no banco e em public. Seis event triggers ativos, inclusive pgrst_ddl_watch e pgrst_drop_watch. Observar seus nomes não demonstra atualização efetiva do cache. As duas ACLs padrão de funções em public, para postgres e supabase_admin, incluem anon, authenticated e service_role.

**CONFIRMADO.** Oito corpos `prosrc` coincidem com as oito referências SHA-256 integrais no bloco C13.2. Uma assinatura por nome, proprietário postgres, SECURITY DEFINER e search_path=public em todas. A sessão tem direitos do proprietário nas oito. A coluna de definição traz prefixos SHA-256 para identificação do recorte, sem copiar os corpos. Parâmetros na ordem de chamada. T significa authenticated, S significa service_role, A significa anon. O número de dependentes é apenas o de referências diretas do catálogo.

| Função | Parâmetros observados | Retorno | EXECUTE efetivo | Dependentes | Definição |
|---|---|---|---|---:|---|
| admin_payout_context | p_implementation_id uuid, p_competence text | jsonb | T S | 0 | 309c9c02c481 |
| admin_publish_owner_workspace | p_implementation_id uuid, p_hash text, p_snapshot jsonb | uuid | T S | 0 | d0e3f87def09 |
| has_admin_role | VARIADIC roles admin_role[] | boolean | A T S e PUBLIC | 225 | 07c437cf8f15 |
| owner_can_access_implementation | p_implementation_id uuid | boolean | A T S e PUBLIC | 9 | 72df6127e511 |
| owner_workspace_for_account | p_implementation_id uuid | jsonb | T S | 0 | 91b192d1dde6 |
| owner_workspace_guest_document | p_hash text, p_reservation_id uuid | text | T S | 0 | 58dce6dfa261 |
| owner_workspace_resolve | p_hash text | jsonb | A T S | 0 | a395e97dd3c5 |
| public_stayo_charge | p_hash text | jsonb | A T S | 0 | 06379f79e154 |

**CONFIRMADO.** O serviço tem EXECUTE nas oito, seis a mais que no recorte sintético padrão. Todas as 39 relações têm SELECT integral para a sessão, RLS habilitada, nenhuma com FORCE RLS. Nenhuma view dependente direta retornada. Das 39, 34 concedem as cinco permissões examinadas aos três papéis. Em owner_onboarding_profiles, owner_payout_accounts, owner_portal_invitations e proposal_share_links o anon não as tem. Em storage.objects, anon e authenticated têm as quatro primeiras, sem TRUNCATE. O serviço tem as cinco nas 39 e BYPASSRLS. ACL ampla não demonstra acesso efetivo por linha. TRUNCATE merece controle próprio. Sem alteração de grants.

| Inventário de 39 relações | Admin real | Recorte local antes da instalação |
|---|---:|---:|
| Políticas | 98 permissivas, 0 restritivas | 66 |
| Índices | 105 | 83 |
| Gatilhos não internos | 29 | 12 |
| FKs distintas por relação e nome | 100 | 52 |

**CONFIRMADO.** No real, 245 constraints distintas nas duas direções. A única sem validação integral é icc_administration_fee_range_chk, prevista como NOT VALID na [0025](../../../drizzle/migrations/0025_contract_conditions_cleaning.sql). Não atesta erro cadastral nem autoriza validá-la. Índices inventariados válidos e prontos, gatilhos sem desativação detectada. Os prefixos SHA-256 dos índices únicos de vínculo parcial (67a9498041fe), reserva global (89aa9984501d) e limpeza parcial (25ce0e562eb3) conferem com o laboratório. owner_records trouxe apenas a primary key entre os índices únicos. Sem índice de unicidade de core_owner_id nessa tabela. A C1 não depende dele.

**CONFIRMADO.** As funções dos dois gatilhos de criação e remoção de rotina em payout_reservations têm prefixo 6608e39692, coincidente com o recorte. Na implantação real há ainda implementation_channels_prune, implementation_field_sources_trg e project_bedrooms_compatibility_mirror além dos dois gatilhos do laboratório. As políticas de implantação, reserva e links conferiram nos prefixos observados. Em Storage há 23 políticas anteriores, inclusive as três de recibos que coincidem nos prefixos dos filtros com o laboratório. Não há colisão c1_ nos gatilhos ou políticas examinados. **NÃO VERIFICADO** o comportamento combinado de todos os corpos, ACLs de coluna, dependências dinâmicas e políticas adicionais em um clone integral.

**CONFIRMADO nas FKs.** Remover implantação referida por reserva, ajuste ou despesa de imóvel encontra RESTRICT. A tarefa permite SET NULL no vínculo à reserva e à implantação. Preparação segue a reserva por CASCADE, o ajuste usa RESTRICT. Equipe e checklist seguem a tarefa por CASCADE. As relações da cobrança com ficha e titular usam NO ACTION. Esses vínculos não reconstituem a origem de publicação avulsa.

### Bloqueio de autoridade em Storage

**CONFIRMADO em W1.** O leitor postgres tem BYPASSRLS, TRIGGER e direitos de proprietário em 38 das 39 relações. Não é superusuário. Em storage.objects o proprietário é supabase_storage_admin, com USAGE, MEMBER e SET falsos para a sessão sobre esse papel. As cinco novas políticas de Storage são parte necessária do pacote. O acesso ao editor não certifica poderes para criá-las.

**CONFIRMADO em isolamento.** [c1-storage13.mjs](../../../tests/sql/c1-storage13.mjs) reproduziu a separação de titularidade, BYPASSRLS, grants na tabela e ACLs amplas de função. Com o papel limitado, o corpo da instalação falhou com 42501 ao criar política e a transação voltou integralmente. No controle positivo sintético, com propriedade comum, o mesmo corpo instalou as cinco políticas e passou no verificador sem 1A. Não se propõe mudar o proprietário, assumir o papel gerenciado ou retirar proteções.

**INFERIDO.** A sessão verificada não demonstra autoridade suficiente para esta instalação. **BLOQUEADO** até a plataforma indicar uma via suportada e ela ser ensaiada com permissões equivalentes, ou até nova proposta de proteção equivalente ser homologada. Nenhum teste de DDL foi feito no banco real.
