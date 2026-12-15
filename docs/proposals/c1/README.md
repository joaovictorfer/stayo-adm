# C1.3 · Homologação da instalação seletiva

15/12/2026 · [Admin #51 em rascunho](https://github.com/joaovictorfer/stayo-adm/pull/51) · `fix/c1-contencao-seletiva` · base `e1018490` · [revisão anterior d02fd6fb](https://github.com/joaovictorfer/stayo-adm/tree/d02fd6fb6a49716c6073d66aac37f48767a552d4/docs/proposals/c1)

**BLOQUEADO. Recomendo não autorizar instalação, ativação, merge ou deploy.** O ensaio identificou uma limitação de permissões para cinco políticas de Storage e duas falhas de transição com operações em curso. Não há prova de isolamento de todas as origens hospedadas. O canal público de cobrança tem um documento vigente de origem inconclusiva. A proteção proposta suspenderia esse canal inteiro e precisa de decisão própria.

**CONFIRMADO.** O trabalho no ambiente real limitou-se a consultas e inspeção do painel. Nenhum ajuste cadastral, mudança de acesso, chamada operacional, importação, cobrança, correção de UUID, publicação, interrupção de job ou ativação. Core e acervo anterior em somente leitura. PRs #49 e #50 preservadas, sem integração. A 1A permanece bloqueada. Sem C2 ou 1B.

## Decisão por requisito

| Requisito | Evidência e consequência |
|---|---|
| [Fontes e versão](evidencias13.md) | **CONFIRMADO** Admin e Core conectados à main dos repositórios stayo-adm e stayoapp, respectivamente. **NÃO VERIFICADO** SHA servido em cada instância. Mantido o [inventário anterior](fontes.md). |
| [C1 sem importação](independencia13.md) | **CONFIRMADO** ausência da RPC no Admin real. Em isolamento o catálogo passou sem 1A, a tentativa de importação falhou sem escrever e o job funcionou. O verificador exige 15 assinaturas e permissões públicas, suspensão privada, 32 tabelas com 96 gatilhos e nove políticas restritivas. A observação da 1A é separada. |
| [Catálogo e Storage](catalogo13.md) | **CONFIRMADO** oito corpos de referência coincidentes e leitura integral das 39 relações. No real, mais gatilhos, FKs, políticas e privilégios do que na base sintética. O leitor não tem direitos do dono de storage.objects. Papel equivalente falhou com 42501 e rollback em laboratório. **BLOQUEADO** até comprovar uma via suportada e equivalente. Não alterar ownership nem retirar políticas. |
| [Alcance real](evidencias13.md) | **CONFIRMADO** 31 fichas, 22 vinculadas, 21 elegíveis, apenas IMP-00015 e IMP-00023 no alvo. Sete reservas conferidas individualmente contra o Core, cinco limpezas e duas despesas. A106 sem vínculo. IMP-00007 fora. Job ativo a cada 15 minutos. **INFERIDO** que 19 continuariam elegíveis após a ativação. |
| [Contas e demonstrativos](escopo13.md) | **CONFIRMADO** cinco contas registradas, três associadas, duas versões publicadas sem vigência, zero identidades coincidentes entre ficha e titular. Nenhum demonstrativo vigente a perder no recorte. O critério também impede novas leituras sem regularização comprovada. Não flexibilizar autorização. |
| [Cobranças](cobrancas13.md) | **CONFIRMADO** duas avulsas, uma vigente com evento de vínculo após publicação. **NÃO VERIFICADO** se pertencem ao piloto ou foram acessadas. A versão candidata recusa o canal de link como um todo, inclusive seus caminhos de serviço. Preserva a consulta administrativa e o histórico. |
| [Transição e recuperação](compatibilidade.md) | **CONFIRMADO em isolamento** instalação inativa sem tráfego e alternativa de corte transacional. Uma escrita em espera prosseguiu após rollback e uma RPC antiga em voo ainda retornou o marcador após commit. [Admissão HTTP local](ensaio13.md) reteve a resposta e drenou o serviço. **BLOQUEADO** sem cobertura equivalente de servidor, REST, Storage, jobs e caminhos diretos. |
| [Core e 404](integridade.md) | **CONFIRMADO no código** finance_excluded também exclui a reserva da projeção administrativa. O 404 desse contrato não comprova exclusão física. Quatro novos cenários preservam as regras anteriores sobre cópia financeira, histórico e dependências. |

## Pacote exato em revisão

**BLOQUEADO para aplicação.** O único DDL candidato é [containment.sql](containment.sql), isolado de migrations automáticas, com transação própria que instala o estado inativo. Código e ensaios em [baa91524](https://github.com/joaovictorfer/stayo-adm/commit/baa91524d9f07e3d0503c12e06d69ca3ac8547e3). O [verificador](release-check.sql) serve apenas para a situação posterior à instalação. A comparação de corpos e a verificação de cache continuam independentes. Não incluir a proposta SQL de importação. Não há script de troca de vínculos, liberação externa ou autorização de corte. O [roteiro](compatibilidade.md) exige autorizações separadas. Nunca reabrir escritores no intervalo inativo.

| Arquivo sob docs/proposals/c1 | Uso | SHA-256 |
|---|---|---|
| [preflight-admin.sql](preflight-admin.sql) | Antes, blocos 1–3 | `a878991e6139e816a3367afa5598f29de7f0e66f987ef42bf7988fafc159d815` |
| [preflight-catalog13.sql](preflight-catalog13.sql) | Antes, comparar depois | `f0beee924dcf2920ad1bdc57a2bed9db314d6ed4a06f32e8ecf7ad47d2024f1f` |
| [preflight-scope13.sql](preflight-scope13.sql) | Antes | `d186d56b86165a55af80804d714c826f69e7e6ccf4b853121c9984e0fd070930` |
| [preflight-charges13.sql](preflight-charges13.sql) | Antes | `8b1dfbd1c8ae9d62d69e55b88de86f9f061e81846eda60d55cabdcd92e344eae` |
| [preflight-window13.sql](preflight-window13.sql) | Antes, W1 antes de W2 | `4119b410e7db0947b1cb690965cd65dda1e37232eb86731a6f5d654c35ff7220` |
| [containment.sql](containment.sql) | Único DDL candidato | `bf03df4c04b6389c94bb99e311d4c8cd37b0d81ce95836214718d25d0a92e249` |
| [release-check.sql](release-check.sql) | Após instalação | `52ad9641cd9ab818fd2a7ae86ff8dd0247ffa2e73308ae18a0a0c6cbc23a8ada` |
| [monitor-admin.sql](monitor-admin.sql) | Bloco 1 antes e depois, 2–3 somente depois | `3d05d0b0b926f67b246a353fdecb99325d551fad3a612a694c0583539b820d73` |

## Evidência de qualidade dirigida

**CONFIRMADO em isolamento.** Typecheck e build aprovados. Build em cópia sem credenciais produtivas, com avisos de configuração e tamanho dos bundles. 22 testes de sincronização e 22 testes financeiros aprovados. Outros 82 testes de sincronização ficaram fora do filtro. Lint em 19 arquivos de código e testes registrou 214 diagnósticos, zero com início em linha adicionada em relação a d02fd6fb. O lint global local não foi repetido. A [CI do HEAD](https://github.com/joaovictorfer/stayo-adm/pull/51/checks) é registrada à parte na PR.

**CONFIRMADO em PostgreSQL 17.6 descartável.** Os oito executores dirigidos abaixo passaram. Os testes de janela e admissão exercitam os dois handlers, falha de metadados, RPC ausente, transações em andamento, preservação das sete reservas, cinco tarefas e duas despesas, além das 57 gravações confirmadas nas 19 fichas livres após recuperação. O teste de escopo compara por código as projeções com os dois contratos de conta. A matriz A–E foi revalidada porque mudou o contrato de instalação. Aviso do carregador CommonJS sobre replaceRouteChunk sem falha.

**CONFIRMADO como histórico.** O consolidado E2E da C1.2 foi 4/12 entre rodadas, com cinco timeouts de convite e três testes que pararam antes de medir o layout. A referência da main também teve oito falhas. Não houve nova suíte global ou E2E desses fluxos na C1.3. O ensaio HTTP local não substitui uma homologação da hospedagem. [Evidências anteriores](https://github.com/joaovictorfer/stayo-adm/blob/d02fd6fb/docs/proposals/c1/README.md).

### Reprodução local

**CONFIRMADO.** Usar checkout da revisão com o objeto e1018490, dependências do lockfile, Node 24 e PostgreSQL 17.6 com pgcrypto no PATH, usuário de sistema comum e ambiente isolado sem credenciais. A lista exclui o executor histórico amplo que instala também a proposta da 1A.

```sh
node tests/sql/c1-catalog13.mjs
node tests/sql/c1-scope13.mjs
node tests/sql/c1-storage13.mjs
node tests/sql/c1-independent13.mjs
node tests/sql/c1-charges13.mjs
node tests/sql/c1-compatibility.mjs
node tests/sql/c1-cutover13.mjs
node tests/sql/c1-admission13.mjs
node_modules/.bin/vitest run src/lib/c1-finance.test.ts
node_modules/.bin/vitest run src/lib/stayo-central/sync-reimport.test.ts src/lib/stayo-central/sync-integrity.test.ts src/lib/stayo-central/sync-c1.test.ts -t 'finance_excluded|404|detalhe|reconsulta o escopo|veto do trigger' --maxWorkers=1
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/vite build
git diff -z --name-only --diff-filter=ACMR d02fd6fb HEAD -- '*.ts' '*.tsx' '*.mjs' | xargs -0 node_modules/.bin/eslint
```

**BLOQUEADO.** Para nova avaliação gerencial, apresentar mecanismo gerenciado de autorização de políticas de Storage, réplica isolada das diferenças estruturais relevantes, controle comprovado de admissão e drenagem em todas as origens, identidade de releases, plano de recuperação pós-commit e decisão sobre a pausa das cobranças. Revalidar leituras antes de qualquer autorização, inclusive as operações em curso. Ver ainda [retomada e nova suspensão](restauracao.md), [privacidade](privacidade.md), [exportações](exportacoes.md), [matriz de escrita](matriz.md) e [histórico de desempenho](benchmark.md).
