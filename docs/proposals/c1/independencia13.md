# C1.3 · Instalação independente da importação de titulares

**CONFIRMADO em isolamento, 15/12/2026.** O artefato de contenção [containment.sql](containment.sql) funciona sem a RPC de importação. A C1.2 exigia essa RPC no verificador e instalava a proposta de importação no ensaio de compatibilidade. Essa dependência dos testes foi removida. O [verificador](release-check.sql) é uma leitura de catálogo **pós-instalação**. Executá-lo antes da instalação deve produzir `catalog_ready = false`.

| Sinal | Interpretação |
|---|---|
| `catalog_ready` | Confere as assinaturas públicas enumeradas, EXECUTE por papel, a assinatura privada de nova suspensão e os três gatilhos habilitados por tabela nas 32 tabelas esperadas e as nove políticas restritivas em relações com RLS. Confere nome, ação, dois papéis, presença das expressões exigidas e dependência da função guardiã. Uma política de Storage presente só para authenticated ou uma política ausente fizeram o resultado cair para oito e impediram aprovação. A semântica das expressões exige conferência própria. Também exige EXECUTE negado aos três papéis da aplicação na cobrança pública. |
| `import_1a_absent` | Informa separadamente a ausência de qualquer função pública chamada `import_owner_v1`. Não participa do cálculo de `catalog_ready`. Se for falso, a premissa desta janela mudou. Interromper e revisar a origem, assinatura, corpo e ACL antes de propor nova janela. |
| `catalog_ready = true` e `import_1a_absent = true` | Situação observada com C1 instalada e desligada, e novamente após o corte local. Manter a importação bloqueada. A leitura isolada desses dois sinais não autoriza abrir tráfego ou ativar a C1. |

**CONFIRMADO no ensaio dirigido.** Na raiz do repositório com as dependências do projeto, histórico de `e1018490` e PostgreSQL 17.6 com pgcrypto no PATH, executar como usuário sem privilégios de root.

```sh
node tests/sql/c1-independent13.mjs
node tests/sql/c1-compatibility.mjs
```

Os dois comandos criam clusters locais descartáveis, em loopback, com dados sintéticos. Nenhum instala a proposta de importação. O primeiro reutiliza apenas um ciclo do cenário de persistência. O segundo confirma as combinações A–E após a retirada da dependência.

| Evidência | Resultado no PostgreSQL 17.6 isolado |
|---|---|
| Pré e pós-instalação | Verificador falso antes da C1 e verdadeiro após o único SQL proposto para a contenção. Controle iniciou inativo. |
| Controles negativos com rollback | Permitir EXECUTE a anon na cobrança reprovou a RPC esperada. Desabilitar um gatilho de tarefas reduziu as tabelas válidas para 31 e reprovou o catálogo. Após rollback, 32 válidas novamente. |
| Job após o corte | 22 fichas vinculadas, 21 elegíveis, 19 concluídas, IMP-00015 e IMP-00023 retidas. 57 gravações conferidas por ID e ficha no banco. Zero remoções. |
| Preservação | Sete reservas, cinco limpezas, duas despesas e ajustes preservados. IMP-00024 permaneceu sem vínculo. IMP-00007 fora da seleção. Sem mudança nas fichas, cadastros ou partes pelo job. |
| Importação indisponível | Após medir o job, foi acrescentado apenas na base de teste um prospect sintético distinto com candidato válido. Com o papel admin, tanto prévia quanto confirmação refizeram a prévia e pararam na RPC ausente. Duas tentativas com `p_preview = true` e nenhuma com `false`. Erro explícito de indisponibilidade e zero alteração das fichas, cadastros, partes ou contagens de contas e convites. |
| Compatibilidade | Os cinco casos mantiveram o comportamento da [matriz](compatibilidade.md), inclusive o veto de catálogo em caso de ausência da RPC da conta e a recuperação do leitor. |

**CONFIRMADO no código.** O ensaio de importação usa o controle de perfil e o handler do servidor, transportes simulados e consultas locais em transações de leitura. O PostgreSQL devolveu `42883` sob service_role para a assinatura ausente. A tradução para `PGRST202` foi simulada. O handler pode consultar a lista do Core antes de chegar à RPC. Um lote sem candidato pode retornar apenas itens para revisão. Nenhum desses resultados comprova que a 1A esteja liberada.

**NÃO VERIFICADO** no ambiente publicado. O teste não usa PostgREST real, o tráfego de clientes antigos, segredos, o banco real ou o agendamento ativo. No ensaio de job, o carregador CommonJS emitiu um aviso de dependência circular em `replaceRouteChunk` sem interromper o ciclo. Catálogo, política, corpo de função, privilégio de proprietário, visibilidade, drenagem, versões e aplicação do corte precisam ser conferidos separadamente.

**BLOQUEADO.** Manter os caminhos da importação fora da liberação. Excluir do pacote C1 o SQL de importação e os ensaios históricos que o instalam, inclusive o executor amplo `tests/sql/c1.mjs` quando chamado diretamente. Seus auxiliares de cluster e fixture são importados pelos testes dirigidos sem disparar a suíte ampla. Não resolver divergências com a PR #50 neste corte.
