# C1.2 · Compatibilidade, integridade e reversibilidade

15/12/2026 · [Stayo Adm, PR #51 em rascunho](https://github.com/joaovictorfer/stayo-adm/pull/51) · `fix/c1-contencao-seletiva` · base `e1018490`

**Recomendação técnica — BLOQUEADO para aplicação.** Encaminhar a correção para revisão gerencial isolada. Permanecem pendências de autorização, catálogo, proteção de tráfego entre versões, cobrança pública e qualidade. Nenhum SQL executado em ambiente real nesta etapa. Nenhuma alteração do Core, job real, cadastro, acesso, pagamento ou publicação. Sem merge ou deploy. Não há correção produtiva de UUIDs, C2 ou 1B.

**CONFIRMADO.** O painel Git do projeto Stayo App identifica `joaovictorfer/stayoapp` em `main`. O [inventário de repositórios e PRs](fontes.md) identifica três PRs abertas no repositório anterior, diferenças que impedem copiá-las em bloco, e os 13 arquivos comuns às PRs #50 e #51. As PRs #49 e #50 foram preservadas.

**CONFIRMADO em isolamento.** O novo corte após retomada abrange os dois IDs autorizados já reconciliados em dados sintéticos. A falha provocada no primeiro ciclo produziu 20 fichas completas e uma parcial. A nova suspensão reteve as duas fichas sem reverter as 60 gravações confirmadas e manteve as outras 19 em operação. A verificação rejeitou uma retomada com referência de continuidade divergente.

## Comparação com a C1.1

| Apontamento | Antes | Correção e prova |
|---|---|---|
| Contratos incompatíveis | A projeção SQL anterior omitia chaves exigidas pelo leitor da main. O servidor novo dependia de funções ausentes. | **CONFIRMADO.** [Matriz A–E, ordem de instalação e recuperação](compatibilidade.md). Leitor anterior de conta recebe marcadores constantes. Clientes novos exigem RPCs v12. O [controle de catálogo](release-check.sql) recusou versões incompletas. |
| Novo incidente após retomada | O primeiro corte só aceitava os UUIDs invertidos. A referência de aprovação não abrangia todo o histórico derivado. | **CONFIRMADO.** [Transições e reversão](restauracao.md). Nova suspensão específica para o par corrigido. Cinco disputas alteraram só derivados e uma invalidou a nova suspensão. O log do PostgreSQL registrou as recusas. A retenção financeira e externa continua independente da retomada. |
| Integridade das reservas | A lista admitia inconsistências e o 404 financeiro podia remover uma reserva operacional. | **CONFIRMADO.** [Matriz de sincronização](integridade.md). Validação do contrato, detalhe operacional antes da remoção, preservação de IDs em mudança de mês e revisão de históricos protegidos. O banco recusa remover reserva Central com tarefa, preparação, ajuste ou publicação vinculada. |
| Acesso externo | Conta e link recebiam valores. O portal filtrava reservas no navegador. | **CONFIRMADO.** [Matriz de acesso](privacidade.md). O link do demonstrativo apenas orienta a autenticação. A consulta financeira exige beneficiário, sessão e origem válidos. A consulta genérica e estimativas do navegador foram retiradas. Não foi criado um contrato novo de calendário. |
| Exposição após retomada | A autorização de exportação seguia o estado operacional. | **CONFIRMADO.** [Matriz financeira](exportacoes.md). O controle de saída continua retido para ambos os alvos e veta a seleção mista inteira. Abrange PDFs, contexto de pagamento e leitura de recibos. A cobrança pública legada tem contrato independente. |
| Custo por ciclo | 378 chamadas de banco desligada e 344 ativa. | **CONFIRMADO.** [Medições e persistência](benchmark.md). 336 e 306 chamadas, respectivamente, contra 315 da main. A condição comercial é lida uma vez por ficha no lote. As 63 e 58 consultas de escopo permanecem. |

**CONFIRMADO em isolamento.** Em sete ciclos por variante havia 22 fichas vinculadas, 21 elegíveis, duas retidas quando ativa e 19 livres. IMP-00007 ficou como prospecto e IMP-00024 permaneceu sem vínculo. Foram preservados sete IDs de reserva, cinco tarefas, duas despesas, ajustes e histórico de novembro. A comparação dos valores brutos sintéticos das fichas livres e do piloto, e das duas despesas, apresentou diferença zero. A [matriz de proporcionalidade](matriz.md) mantém 32 tabelas e 96 gatilhos, com nove políticas restritivas na proposta.

**INFERIDO.** A redução de chamadas pode ajudar quando há latência. Na rodada comparativa com atraso simulado de 2 ms, a mediana ativa caiu de 1.291,6 para 998,0 ms. Sem atraso, subiu de 236,4 para 349,5 ms e variou entre execuções. Não há evidência de ganho uniforme ou capacidade produtiva.

## Evidências e reprodução

**CONFIRMADO.** O [estado anterior fafa23cb](https://github.com/joaovictorfer/stayo-adm/tree/fafa23cb5a7847589a2e9fbc56c6f6380e488759/docs/proposals/c1) preserva a documentação da C1.1. Revisar separadamente [SQL e testes de banco](https://github.com/joaovictorfer/stayo-adm/commit/f314bceb26dd781db4f1191ef9fe43baea70d91f) e [aplicação e integração](https://github.com/joaovictorfer/stayo-adm/commit/4945e7d0cbe1759432e3d8e5c7922479a4e72cfd). Todas as propostas SQL seguem fora de diretórios de aplicação automática.

| Ensaio local | Resultado verificado |
|---|---|
| Typecheck e build | Passaram. Houve avisos de APIs obsoletas. |
| Vitest | 874/874 em 108 arquivos. Na primeira execução, dois testes antigos de Pix falharam na leitura da nova RPC. As simulações foram atualizadas sem remover as asserções de bloqueio. Foi acrescentado o teste de indisponibilidade do contrato. |
| PostgreSQL 17.6 | Passaram permissões e negações por perfil, concorrência, retenção, privacidade, compatibilidade, recuperação e persistência. As 32 verificações BEFORE usam as tabelas do ensaio. Os 64 vetos de AFTER e TRUNCATE da matriz usam cópias temporárias. |
| Interface isolada | Chromium com componentes reais em 375, 390, 430, 768 e 1.440 px. Sem requisições a provedores. |
| ESLint | Reprovado. Main com 16.709 erros, C1.1 com 16.266 e C1.2 com 16.212. Todas com 60 avisos. Zero diagnósticos com início nas linhas adicionadas em relação à main. |
| Playwright | Referência anterior da mesma main com 4/12. Na primeira execução integral da C1.2, 1/12 com interrupção do servidor local. O teste de segredos no bundle passou. Após iniciar novo servidor, os três casos de proposta passaram, inclusive a v1. Os três casos de layout foram reconferidos sem trace devido a falta de espaço na gravação de um artefato. Os três pararam em “Implantações” antes de medir a interface. Os cinco convites excederam 30 s. Consolidado de casos válidos entre rodadas de 4/12, com os mesmos oito casos reprovados da referência. A [intermitência da v1](e2e-v1.md) permanece registrada. |
| CI | A descrição da PR registra o workflow correspondente ao HEAD final. Testes locais não substituem o resultado do GitHub. |

Usar um clone com os objetos Git `e1018490` e `fafa23cb`, dependências do lockfile, Node 24, Bun, Chromium e PostgreSQL 17.6 no PATH. Usar usuário local sem privilégios de sistema, ambiente sem credenciais e tráfego externo vedado. O teste E2E requer apenas o adaptador local. Não misturar build e E2E no mesmo diretório durante o ensaio.

```sh
node tests/sql/c1.mjs
node tests/sql/c1-compatibility.mjs
node tests/sql/c1-job.mjs
bunx tsc --noEmit -p tsconfig.json
bunx vitest run --maxWorkers=3
node tests/ui/c1-review.mjs
bun run build
bun run lint
CI=1 bunx playwright test --workers=1 --retries=0
```

## Antes de qualquer decisão produtiva

**NÃO VERIFICADO na C1.2.** Os [dados reais da etapa anterior](evidencias.md) foram preservados como histórico. O agendamento estava ativo com as duas fichas elegíveis naquela leitura. A C1.2 não interrompeu esse risco. Reconfirmar as chaves individuais das reservas, a visibilidade do Core, o catálogo e as policies, a cobertura de logs, o estado de sessões e o SHA efetivamente servido. Os testes usam PostgreSQL real isolado, dados sintéticos e transporte simulado. Um commit cuja confirmação se perdeu na rede exige leitura antes de qualquer repetição.

**BLOQUEADO.** Uma instalação inicialmente inativa altera os contratos do portal, publicação, competências liquidadas, leituras de recibos, contexto financeiro e exclusões com dependências. Não reabrir tráfego incompatível. A capacidade de cobrança pública fora dos alvos ainda exige revisão específica. A retenção não recolhe downloads, URLs assinadas ou dados já carregados. Reverter estrutura, desligar o controle e retomar operação são decisões distintas. Nenhum procedimento aqui autoriza uma intervenção.

- [containment.sql](containment.sql) · SHA-256 `37f8a27d99b930fafd7dd536e00d4148925f14d32a7172763291772366c56dc8`
- [owner-import-v1.sql](../owner-import-v1.sql) · SHA-256 `7c1cdbd9883d4adc924604dd535ac97b58c6011c90bbc7961c6b44c05db83c19`
