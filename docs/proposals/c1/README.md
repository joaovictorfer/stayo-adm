# C1.1 · Revisão da contenção seletiva

15/12/2026 · Stayo Adm · [PR #51 em rascunho](https://github.com/joaovictorfer/stayo-adm/pull/51)

**CONFIRMADO em isolamento.** O handler real processou as 19 fichas livres em duas rodadas. Preservou as sete reservas das duas fichas protegidas, suas cinco limpezas e as duas despesas. Uma falha de gravação provocada resultou em 18 completas, uma parcial e duas omitidas. Desativar o controle não libera os alvos enquanto os vínculos estiverem invertidos.

**BLOQUEADO para aplicação.** O agendamento observado no Admin continuava ativo e as duas fichas continuavam elegíveis. Esta PR não contém deploy, instalação real, corte, correção de vínculo, autorização de retomada ou liberação do portal. Não houve alteração de dados reais, disparo de job, consumo de convite, revogação ou intervenção no Core. C2 e Etapa 1B seguem pendentes.

## Roteiro de revisão

- [Evidências sanitizadas dos dois projetos](evidencias.md)
- [32 relações, 96 gatilhos, alternativas e testes](matriz.md)
- [Persistência, simulação de falhas, medições e locks](benchmark.md)
- [Privacidade do portal, conta e link](privacidade.md)
- [Ativação, desativação, retomada e restauração estrutural](restauracao.md)
- [Diagnóstico da intermitência da proposta v1](e2e-v1.md)

**CONFIRMADO no GitHub.** A correção é incremental sobre [416c0f81](https://github.com/joaovictorfer/stayo-adm/tree/416c0f8116dc608d364e0e273166ae60a77390d0/docs/proposals/c1). O histórico nesse SHA registra o parecer anterior, inclusive os limites das leituras e dos testes daquela execução. O procedimento antigo de reversão foi substituído por [três etapas independentes](restauracao.md). A base permanece `e1018490`. As PRs #49 e #50 foram conferidas nos SHAs `0d8c6be2` e `9646b4f0`. Não houve incorporação de uma branch inteira. Os diffs de [banco e testes SQL](https://github.com/joaovictorfer/stayo-adm/commit/ed0974971e86b88fb486d44038f4f95b97e79df6) e [aplicação e testes de integração](https://github.com/joaovictorfer/stayo-adm/commit/09eeabd192a8ba917100377ddf3c032cd2f4a574) estão separados para revisão.

## Comparação por apontamento

**CONFIRMADO no código e nas execuções sintéticas, salvo indicação específica.**

| Item | Situação anterior | Correção e evidência |
|---|---|---|
| 1 e 2 · Fontes | O último relatório dependia de contagens gerenciais. | Os dois editores foram identificados antes de cada consulta. A [conferência real](evidencias.md) distingue resultado agregado, correspondência por ID e verificações pendentes. |
| 3 · Titularidade | A RPC temporária podia completar a identidade de um titular local. | Removida da proposta. O servidor reutiliza o contrato de prévia e confirmação da #50. Nenhum UPDATE em owner_records. Projeto, partes, pessoa, contas e convites são reconferidos antes da escrita. |
| 4 · Autorização | A união dos identificadores poderia alcançar uma terceira ficha no corte. | A identificação continua independente. O corte sob lock exige exatamente duas fichas, IDs, códigos, estados, UUIDs e versão aprovada. Cenários com três ou quatro fichas, versão obsoleta e trabalho pendente foram recusados. |
| 5 · Seletividade | A seleção SQL e os mocks isolados não provavam o ciclo completo. | POST real com API Core sintética, cliente Supabase e ponte local para PostgreSQL. O cenário tem 22 vinculadas, 21 operacionais e duas em revisão. IMP-00007 é prospecto fora do job. IMP-00024 permanece sem vínculo. |
| 6 · Baixa invisível | Na main sob as políticas simuladas, operations via zero baixas e alterava uma reserva liquidada. | O banco protege origem e destino por ficha e competência, inclusive com C1 inativa. O teste passou sem ampliar a leitura do operador. Outro mês continuou editável. O teste concorrente esperou a confirmação da baixa e recebeu PT409. |
| 6 · Operações compostas | Equipe, checklist, responsável, limpeza, pagamentos e arquivos tinham janelas entre chamadas. | RPCs transacionais para equipe e atribuição, template, limpeza e confirmação de cobrança. Cinco disputas reais com o corte e cinco falhas injetadas com rollback. Sete cenários com operações externas pendentes impediram o corte. |
| 7 · Acesso externo | Documento e identificação de hóspedes estavam disponíveis em caminhos legados. Uma origem já removida podia escapar da conferência. | O servidor e as RPCs do workspace restringem os campos externos. Documento completo negado. Referências cruzadas, ausentes e ambíguas invalidam o relatório. Testada a leitura por conta e por link em quatro estados, mantendo o JSON armazenado. |
| 8 · Interface | Era possível interpretar carregamento ou erro como ausência de bloqueio. | Ações dependentes permanecem indisponíveis até a confirmação. Há aviso e nova tentativa. Componentes reais em Chromium offline cobriram 375, 390, 430, 768 e 1.440 px, inclusive falha após cache e seleção mista. |
| 9 · Job | O total podia incluir uma ficha com gravação incompleta. | `eligibleProjects`, `completedProjects`, `partialProjects`, `failedProjects`, `skippedProjects`, `skippedReservations`, `readFailures`, `writeFailures` e `authorizationFailures`. O campo legado `properties` conta apenas fichas completas. Um erro de população deixa o universo desconhecido. |
| 10 · Reversão | Desligar podia liberar processamento sem reconciliação. | Estado pendente mantém o veto. A retomada exige outra aprovação, vínculos corrigidos e continuidade dos dados. No teste foram preservados sete IDs, cinco tarefas e duas despesas. Acesso externo e pagamentos seguem retidos. |
| 11 · Proporcionalidade | A cobertura física não estava justificada tabela por tabela. | Matriz com risco e alternativa. Teste verifica conjunto exato e 32 vetos BEFORE nas tabelas de teste. Os 64 ensaios de AFTER e TRUNCATE usam cópias temporárias vazias. Nenhum gatilho de produção foi alterado. |
| 12 · Qualidade | 24 apontamentos em linhas alteradas e falha intermitente adicional. | Zero apontamentos nas linhas do diff contra a main. A proposta v1 chegou a mostrar o conteúdo esperado logo após o prazo. O teste original foi preservado. |

## Titularidade e separação de responsabilidades

**CONFIRMADO.** Foram aproveitados somente o seletor, o planejamento, o diálogo, os testes pertinentes e a proposta `import_owner_v1` de #50. [owner-import-v1.sql](../owner-import-v1.sql) é uma **proposta permanente separada**, fora de migrations, com pré-requisito e revisão próprios. Ela inclui índice único parcial para identidades oficiais preenchidas. Duplicidade histórica exige parar. Não aplicar as duas versões da proposta nem instalar simultaneamente a RPC temporária da C1 original.

- A prévia global exige `admin` ou `super_admin` ativo. O navegador não fornece titular, contato, ID do ator nem seleção arbitrária. Uma página incompleta, repetida ou truncada invalida a leitura. O modo confirmação recalcula o plano e confere seu resumo antes de gravar. O acesso à RPC fica restrito ao servidor, que reconfirma o perfil do ator.
- Vínculo vigente inequívoco exige ID exato, papel, estado, início e término interpretáveis. A presença concorrente de coproprietário ou representante vigente leva à revisão. Beneficiário e semelhança de nome não comprovam identidade. Uma pessoa candidata a novas ligações simultâneas em várias fichas fica pendente de revisão.
- O cadastro local já preenchido precisa corresponder à chave oficial. Se houver compartilhamento por outra ficha, titular divergente, acesso potencial por convite, conta, publicação ou mudança de fase, a ficha fica para revisão. Uma nova pessoa só é criada quando não há cadastro local conflitante. A criação e a ligação ocorrem na mesma transação, sem atualizar os contatos existentes.
- A confirmação toma locks breves para impedir referências concorrentes durante a validação. Há custo potencial para outros cadastros. A prévia não toma esses locks. A atomicidade é por ficha. Uma falha tardia não desfaz as fichas anteriores. Uma nova prévia deve revalidar o lote. A trava de escrita da contenção independe do importador.

## Impacto de uma instalação futura

**CONFIRMADO em isolamento.** [containment.sql](containment.sql) instala o controle seletivo desligado. O custo da linha de controle, a proteção de competências, a atomicidade das RPCs, a validação de origem e a minimização dos dados externos já valem nessa condição. A primeira instalação desligada permite o processamento das fichas invertidas até o corte. A desativação posterior tem comportamento diferente, pois deixa a operação pendente. O estado de retomada mantém a retenção externa. Não há liberação financeira automática. O plano de instalação precisa coordenar versões e janela de transição.

**INFERIDO.** A primeira versão de aplicação que depende das novas RPCs pode bloquear fluxos livres se o catálogo estiver incompleto. Clientes antigos sem proteção de operações externas devem ser drenados. O custo real depende de latência, volume e concorrência. Os dados de [desempenho](benchmark.md) são de um ambiente local. Uma instrução SQL única com várias fichas pode ser inteiramente recusada, enquanto os lotes da aplicação separam cada item. O HTTP 200 pode representar contenção esperada ou processamento parcial. Conferir os contadores e o estado do corpo da resposta.

**BLOQUEADO.** A conferência real ainda precisa validar o catálogo completo, autorizações, rastreio das chaves de reserva e trabalhos em trânsito. A instalação das duas propostas, a disponibilização de clientes, a ativação e cada transição exigem revisão e autorização específicas. A referência à PR #33 não autoriza qualquer delas.

## Execuções reproduzíveis

**CONFIRMADO.** Ambiente sem chaves externas, com dependências do lockfile, Node, Bun, Chromium offline e binários PostgreSQL 17.6 no PATH, sob usuário sem privilégios de sistema. O banco temporário usa loopback. Auth e Storage são simulados. O teste do job precisa da referência Git da main indicada no [método](benchmark.md).

```sh
node tests/sql/c1.mjs
node tests/sql/c1-job.mjs
bunx tsc --noEmit -p tsconfig.json
bunx vitest run --maxWorkers=3
bun run build
node tests/ui/c1-review.mjs
bun run lint
bun run test:e2e
```

| Verificação | Resultado |
|---|---|
| PostgreSQL, handler e UI offline | Aprovados. Asserções de persistência, seletividade, concorrência e retorno operacional descritas acima. |
| Vitest | 820/820 em 107 arquivos |
| Typecheck e build | Aprovados, com avisos de APIs obsoletas no build |
| Lint global | Reprovado. Main com 16.709 erros e 60 avisos. C1 original com 16.421 e 60. C1.1 com 16.266 e 60. Comparação pela linha inicial dos diagnósticos do ESLint contra os trechos adicionados em relação à main. |
| E2E | Rodada integral C1.1 com 4/12, mesma contagem e mesmos casos reprovados da referência main. Cinco convites excederam o tempo de espera. Três testes pararam no título Implantações antes das asserções de layout. Passaram v1, v2, proposta inexistente e inspeção do bundle. No diagnóstico separado da v1 houve 3/3 na main e 2/3 na C1.1. O resultado integral não elimina a intermitência. |
| CI | Verificar a execução do SHA final na PR. Resultado local e execução do GitHub são independentes. |

**Identificação dos artefatos SQL revisados em isolamento**

- `containment.sql` — SHA-256 `5507e622599987d8e840a33addcba278bcc26cc8e0dd654f2338b80548332246`
- `owner-import-v1.sql` — SHA-256 `7c1cdbd9883d4adc924604dd535ac97b58c6011c90bbc7961c6b44c05db83c19`
