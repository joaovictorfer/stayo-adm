# C1.2 · Conexão oficial e limites entre repositórios

15/12/2026 · Conferência do projeto no Lovable e dos repositórios no GitHub.

## Para onde destinar o trabalho

**CONFIRMADO no Lovable.** No [projeto Stayo App](https://lovable.dev/projects/75d7c43f-433a-4f45-80da-6ff00330bfc9), em Desenvolvimento → Git → GitHub, a linha exibiu `joaovictorfer/stayoapp`, `Connected`, branch `main`. O campo HTTPS exibiu `https://github.com/joaovictorfer/stayoapp.git`. A consulta foi feita na interface autenticada após erro interno do conector. Nenhuma configuração foi editada.

| Domínio | Repositório e ID no GitHub | Branch e versão lidas | Destino |
|---|---|---|---|
| Guia e API Central | [joaovictorfer/stayoapp](https://github.com/joaovictorfer/stayoapp) · 1370184777 | [main bc609614](https://github.com/joaovictorfer/stayoapp/tree/bc609614819efb3a243b2d47319859ebd87ae792) | Oficial para trabalho futuro do Core após autorização |
| Acervo anterior | [joaovictorfer/STAYO.APP](https://github.com/joaovictorfer/STAYO.APP) · 1235060558 | [main a4cadb7c](https://github.com/joaovictorfer/STAYO.APP/tree/a4cadb7c7ca6d51df60662d4fc41c70d44d68f1d) | Preservar para comparação |
| Admin | [joaovictorfer/stayo-adm](https://github.com/joaovictorfer/stayo-adm) · projeto Stayo Adm `696b2125-0bf9-4538-8458-05d88fc5e8a2` | [main e1018490](https://github.com/joaovictorfer/stayo-adm/tree/e10184905c807ee7f941e59423ba8c401e231cc9) | C1.2 exclusivamente na [PR #51](https://github.com/joaovictorfer/stayo-adm/pull/51) |

**CONFIRMADO no código.** A [origem do Admin](../../../src/lib/stayo-central/contracts.ts) coincide com o [handoff oficial para o Admin](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/docs/api/HANDOFF-STAYO-ADMIN.md) e a [rota da API](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/routes/api.v1.admin.reservations.ts). Os caminhos dessa rota, da paginação e do handoff retornaram 404 na outra main. O mesmo arquivo de configuração do Supabase existe nas duas árvores. Isso não demonstra a conexão Git, a execução de um deploy ou o isolamento físico dos bancos.

**NÃO VERIFICADO.** O SHA que atende cada requisição produtiva, as credenciais, outros consumidores do repositório antigo, as automações de outras contas e o destino de eventuais ambientes históricos. Nenhuma requisição operacional ao Core foi usada para produzir essa conclusão.

## PRs do Guia

**CONFIRMADO no GitHub.** Busca de todas as PRs dos dois repositórios. Seis registros no anterior, três já integrados e três abertos. No oficial foram encontradas 26 PRs, com seis abertas. As três abertas no anterior foram criadas em agosto ou setembro. Todas apontam à main daquele repositório. Nenhuma delas entrega código à branch conectada ao projeto Stayo App. A data em que cada uma foi aberta não comprova que seu destino estivesse errado à época.

| PR fora do destino atual | Comparação | Recomendação técnica |
|---|---|---|
| [#4 · Momento no Guia](https://github.com/joaovictorfer/STAYO.APP/pull/4) · rascunho `3a89adec` | O [seletor atual](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/src/components/guide/guide-local-view.tsx) já distingue agora, depois e amanhã. Mantém o filtro de disponibilidade independente. A proposta antiga une essas escolhas e recupera a escolha de momento pela URL. | Reavaliar apenas a persistência pela URL. Evitar regressão no filtro. |
| [#5 · Condfy](https://github.com/joaovictorfer/STAYO.APP/pull/5) · rascunho `be53192f` | Há [réplica #1](https://github.com/joaovictorfer/stayoapp/pull/1) `e72d5ed5` no oficial. Dos 38 caminhos comuns, 23 patches coincidem e 15 divergem. As seis migrations da origem têm correspondentes renomeadas. A [0136](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/drizzle/migrations/0136_retire_condfy_triggers_functions.sql) retira gatilhos daquela solução. A [0170](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/drizzle/migrations/0170_condfy_vps_worker.sql) traz outra fila. | Evitar integrar qualquer cópia em bloco. Comparar lacunas com o fluxo vigente e preservar os testes de retirada da versão anterior. |
| [#6 · Financeiro VF Hub](https://github.com/joaovictorfer/STAYO.APP/pull/6) · aberta `bb5d8e63` | A rota `src/routes/api.public.vf-finance-feed.ts` não está na main conectada. Existe [contrato financeiro V1](https://github.com/joaovictorfer/stayoapp/blob/bc609614819efb3a243b2d47319859ebd87ae792/docs/api/HANDOFF-VF-FINANCEIRO.md). Equivalência de serviços, faturas, recebíveis e consumidores não comprovada. | Priorizar a comparação do contrato com o consumidor VF. Se faltar algo, levar somente a diferença autorizada ao oficial. Preservar a PR e o histórico até lá. |

**CONFIRMADO.** No oficial estão abertas [#1](https://github.com/joaovictorfer/stayoapp/pull/1), [#11](https://github.com/joaovictorfer/stayoapp/pull/11), [#21](https://github.com/joaovictorfer/stayoapp/pull/21), [#22](https://github.com/joaovictorfer/stayoapp/pull/22), [#23](https://github.com/joaovictorfer/stayoapp/pull/23) e [#25](https://github.com/joaovictorfer/stayoapp/pull/25). Essa é uma verificação do destino. Não é homologação funcional dessas PRs.

**BLOQUEADO nesta fase.** O Core é somente leitura. Nenhuma PR no Core foi aberta, editada, integrada ou fechada. Nenhum repositório ou branch foi excluído. Atualizar a referência histórica com ponto nas instruções do Work requer decisão do responsável. Para a próxima demanda de Guia, reconferir o projeto e a conexão acima antes de abrir qualquer PR.

## Arquivos comuns às PRs do Admin

**CONFIRMADO.** [#49](https://github.com/joaovictorfer/stayo-adm/pull/49) em `0d8c6be2`, [#50](https://github.com/joaovictorfer/stayo-adm/pull/50) em `9646b4f0`. As duas são rascunhos preservados. A interseção da #50 com a #51 tinha 12 caminhos no início e tem 13 após a C1.2. O teste de suporte de sincronização passou a fazer parte da interseção. A comparação usa os caminhos de cada diff contra a mesma main, seguida de comparação do conteúdo por caminho.

| Caminho | Diferença relevante na #51 |
|---|---|
| `docs/proposals/owner-import-v1.sql` | Mesmo contrato lógico, revisão mais estrita de versão, estado, isolamento, compartilhamento e acesso. Objetos homônimos. Nunca instalar as duas cópias. |
| `src/components/admin/OwnerImportDialog.tsx` | Conteúdo idêntico. |
| `src/components/admin/SyncUpcomingButton.tsx` | Estado de escopo e aviso de omissões, falhas e pendências. |
| `src/lib/stayo-central/owner-import.server.ts` | Escopo, exclusão controlada, validação das partes e dos candidatos compartilhados. |
| `src/lib/stayo-central/owner-import.test.ts` | Casos de contenção e identidade adicional. |
| `src/lib/stayo-central/owner-import.ts` | Vínculo inconclusivo entra em revisão. |
| `src/lib/stayo-central/sync-reimport.test.ts` | Reimportação, preservação e contrato da lista. |
| `src/lib/stayo-central/sync-support.test.ts` | Cenários de paginação e dados sintéticos atualizados. |
| `src/lib/stayo-central/sync-support.ts` | Validação de página e contadores distintos. |
| `src/lib/stayo-central/sync.functions.test.ts` | Ajustes do contrato de transporte e persistência. |
| `src/lib/stayo-central/sync.functions.ts` | Seleção do servidor e importação de titulares sob escopo. |
| `src/lib/stayo-central/sync.server.ts` | Validação, preservação, estado parcial e veto por gravação. |
| `src/routes/financeiro.repasses.tsx` | Seleção e emissão condicionadas, status e revisão de sincronização. |

**BLOQUEADO para integração automática.** Antes de integrar qualquer uma das duas, escolher uma única definição permanente de `import_owner_v1`, conferir o catálogo e os índices e reconciliar os 12 conteúdos divergentes. O diálogo idêntico sozinho não garante compatibilidade. Revalidar permissões, prévia, gravação, histórico, contenção e desempenho. Não houve merge entre essas branches.
