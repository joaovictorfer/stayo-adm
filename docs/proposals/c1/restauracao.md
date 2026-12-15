# C1.1 · Corte, desativação, retomada e restauração

**BLOQUEADO em produção.** Esta sequência é uma proposta de revisão. Não há autorização de instalação ou de transição. Nenhum comando de alteração integra os arquivos de diagnóstico. As referências aos procedimentos privados abaixo descrevem funções mutáveis.

## Estados propostos

**CONFIRMADO em PostgreSQL isolado.** O fluxo só aceita as transições na ordem da tabela. O espaço privado `c1` não deve ser exposto ao PostgREST. Os perfis do aplicativo e o serviço de sincronização não recebem autorização para alterar o controle.

| Estado | `active` | `resume_pending` | `external_hold` | Efeito nos dois alvos |
|---|---|---|---|---|
| Instalada, sem corte | falso | falso | falso | A contenção seletiva está desligada. Valem os controles permanentes de competência liquidada, atomicidade e privacidade. |
| Contenção | verdadeiro | falso | verdadeiro | Escrita protegida e exposição externa suspensa. |
| A · Controle desativado | falso | verdadeiro | verdadeiro | A barreira operacional continua em vigor até nova revisão. O job permanece impedido de processar os alvos. |
| B · Operação retomada | falso | falso | verdadeiro | A sincronização e as rotinas operacionais podem voltar. A proteção dos vínculos, pagamentos, cobranças, capacidades e acessos externos continua. |
| C · Restauração estrutural | Fora do fluxo automático | — | — | Exige projeto de restauração e aprovação próprios. |

A consulta administrativa `c1_review_scope` conserva o bloqueio efetivo enquanto `active` ou `resume_pending` estiver verdadeiro. As rotas externas de serviço usam `c1_external_scope`. As verificações de conta, link e Storage preservam o bloqueio externo mesmo após B. Nenhuma dessas transições dispara importações, pagamentos, entregas ou revogações.

## Preparação e corte

**BLOQUEADO sem revisão do catálogo real.** O operador deve confirmar o projeto Stayo Adm `696b2125-0bf9-4538-8458-05d88fc5e8a2`, os SHAs do código e dos artefatos publicados e a versão conferida da proposta. A aprovação da PR #33 não se estende à C1.

1. Antes de instalar, guardar o [preflight](preflight-admin.sql), a relação de versões, os resultados sanitizados e o inventário estrutural descrito em C. Reconferir no Core cada reserva e o UUID oficial de origem. Comparar também ajustes, baixas, solicitações, tarefas por competência, vínculos, contas, acessos e arquivos. Se a visibilidade for incompleta ou houver divergência material, parar. A constatação anterior de uma inversão não autoriza assumir o imóvel oficial de toda reserva.
2. Validar no ambiente isolado a versão exata proposta. Uma eventual instalação aprovada deve ser atômica e inicialmente desligada. Confirmar compatibilidade entre clientes, servidor, job e RPCs. Para a operação de importação, conferir separadamente a [proposta permanente](../owner-import-v1.sql).
3. Confirmar ausência de tráfego incompatível nas duas fichas, inclusive clientes de versões anteriores, downloads, prévias já carregadas, arquivos em trânsito e trabalhos iniciados antes do rastreamento. Aguardar os ciclos normais, sem disparar sincronização. Conferir registros pendentes de operações e objetos órfãos. Uma operação com efeito desconhecido exige conciliação própria, sem limpeza automática.
4. Após instalação autorizada, o [monitor](monitor-admin.sql) disponibiliza a versão de escopo. Registrar o JSON integral sob acesso restrito e fixá-lo na aprovação de cada transição. Ele inclui revisão do controle, IDs locais, códigos, UUIDs, estados e versões de linha por `xmin` e instante de atualização em microssegundos. Cada aprovação deve fornecer o valor fixado separadamente. Não recalcular a versão dentro da operação. Os testes geram autorizações sintéticas no cluster descartável.
5. O instalador autorizado usaria `c1.set_active` com estado verdadeiro, referência da autorização sem PII e versão aprovada em transação curta `READ COMMITTED`. Os escritores cobertos mantêm bloqueio compartilhado na linha de controle até o fim da transação. A transição adquire bloqueio exclusivo e revalida em consulta posterior. Uma gravação anterior pode terminar antes do corte. O operador deve conferir as diferenças ocorridas durante a espera.
6. A validação exige os dois IDs e códigos definidos em `c1.targets`, fichas ativas em operação, UUIDs no estado invertido relatado e conjunto exato de duas fichas. A identificação independente alcança também fichas extras, o que impede a ativação. Aguardar todos os registros pendentes, sem reatribuição de IDs, cancelamento ou liberação manual. Erros de versão, estado, autorização, timeout e concorrência exigem parar e reconferir. Não repetir automaticamente.
7. Após qualquer transição autorizada, conferir `c1.control`, `c1.changes`, registros pendentes e os volumes anteriores. O histórico registra evento, estado, versão aprovada, horário, usuário SQL e justificativa. Durante a contenção, observar o próximo ciclo natural e conferir processamento por ficha e resposta do servidor. Um agendamento SQL concluído não comprova sucesso da requisição.

## A · Desativação

**CONFIRMADO em isolamento.** Uma nova aprovação de versão permite a `c1.set_active` registrar estado falso somente a partir do estado ativo, ainda na configuração invertida conferida. A função preserva `resume_pending` e `external_hold`. As duas fichas continuam omitidas pelo job. Retomar enquanto os vínculos estiverem invertidos retorna erro e conserva o bloqueio. Não há liberação implícita, inclusive em repetição do comando.

## B · Retomada operacional

**BLOQUEADO em produção até que haja reconciliação própria.** Esta fase não fornece procedimento produtivo para reconciliar vínculos nem para suspender controles durante a reconciliação. A preparação do cenário no [teste isolado](../../../tests/sql/c1.mjs) exige um cliente do cluster temporário registrado pelo próprio runner. Nenhum estado intermediário liberado é confirmado no banco.

Após reconciliação aprovada separadamente, revisar os identificadores, o imóvel de cada reserva na fonte oficial, o histórico liquidado, as solicitações antigas, as despesas e as tarefas com respectivos checklists e equipes. Exigir validação técnica e gerencial dos resultados. Não reutilizar a aprovação de A.

**CONFIRMADO em isolamento.** A operação privada `c1.resume` exige a referência de autorização e a nova versão. Verifica o estado de espera, a correspondência oficial dos dois UUIDs, a coerência entre tarefas e reservas e uma impressão SHA-256 de continuidade registrada no corte. A impressão considera os IDs das reservas, a chave Central, o UUID ao qual cada uma estava vinculada via ficha, datas, valores, indicadores financeiros, IDs das tarefas, datas e estados, despesas, ajustes, solicitações e baixas. A conferência preserva a atribuição de despesas observada no corte. Divergência exige revisão específica. O digest local não prova o conteúdo de documentos, a titularidade operacional nem o imóvel de origem no Core.

Observar o primeiro ciclo natural sem disparar trabalhos manuais. Conferir IDs e valores antes e depois. Qualquer reprocessamento, mudança não explicada ou tentativa de reabrir publicação interrompe a homologação. A liberação operacional mantém bloqueios financeiros e de acesso externo. Decisões de reabertura exigem avaliação independente.

## C · Restauração estrutural após instalação confirmada

**NÃO VERIFICADO no catálogo real.** A restauração após um commit exige uma proposta incremental própria, elaborada sobre inventário capturado antes da instalação. Não existe retirada automática de controles, remoção em cascata ou script de restauração produtiva nesta PR.

| Objeto | Evidência e ação futuras sob autorização própria |
|---|---|
| Funções preexistentes | Guardar em repositório restrito as definições exatas, assinaturas, donos, ACLs, caminho de busca, privilégios de execução, volatilidade e dependências de `owner_can_access_implementation(uuid)`, `owner_workspace_resolve(text)`, `owner_workspace_for_account(uuid)`, `owner_workspace_guest_document(text,uuid)` e `public_stayo_charge(text)`. Comparar com os hashes do preflight antes de qualquer substituição. A política de privacidade impede restaurar uma rotina que volte a revelar dados de hóspedes. Nesse caso é obrigatória uma substituição segura aprovada. |
| Políticas adicionais | Identificar exclusivamente `c1_project_visibility`, `c1_charge_visibility`, `c1_owner_task_visibility`, `c1_attachment_visibility`, `c1_attachment_storage_visibility`, `c1_storage_insert`, `c1_storage_update` e `c1_storage_delete`. Comparar com todas as políticas preexistentes e o RLS efetivo. Restringir a retirada aos objetos instalados pela versão aprovada, após comprovar controles substitutos e revisão dos links. |
| Triggers | Para cada uma das 32 relações inventariadas, verificar nome, tabela, estado e definição de `c1_before_write`, `c1_after_write` e `c1_before_truncate`. Exigir os 96 vínculos esperados à função `c1.write_guard`. A proteção de competências liquidadas deve estar preservada por solução equivalente antes de qualquer retirada. Conservar os demais gatilhos, índices, FKs e RLS originais. |
| Funções públicas da C1.1 | Mapear consumidores de `c1_review_scope`, `c1_external_scope`, `c1_begin_upload`, `c1_end_upload`, `c1_save_team`, `c1_apply_template`, `c1_mark_clean` e `c1_confirm_charge`. Primeiro migrar todos os consumidores para contratos compatíveis que preservem atomicidade e privacidade. A proposta independente `import_owner_v1` e seu índice não fazem parte dessa retirada. |
| Esquema privado | Exigir fila pendente vazia, inventário de dependências e preservação auditável de `c1.changes`, versões, justificativas e estado. Nenhuma dependência pode ser eliminada implicitamente. A disposição do histórico e das estruturas privadas exige decisão expressa de retenção. |

Ensaiar a versão exata da restauração em PostgreSQL isolado com perfis, chamadas diretas, concorrência e links históricos. Antes de uma eventual execução, conferir de novo os artefatos, drenar clientes antigos e revalidar a autorização. Preservar uma barreira equivalente enquanto houver acessos ou dados sem revisão. Em uma única transação de manutenção revisada, conferir os hashes instalados, cumprir a ordem de dependências, validar substituições e comparar o inventário final com o original e as exceções aprovadas. Abortar se houver drift, operação em trânsito, referência de cliente antigo, exposição de hóspede ou regressão financeira. Após o commit, conferir contas, links e o ciclo natural do job. Uma falha pós-commit exige nova decisão de contenção, sem reativação cega de um escopo antigo.

**CONFIRMADO em isolamento.** Uma colisão sintética no fim da instalação provocou rollback de toda a proposta transacional. O teste comparou as funções e os inventários das 32 tabelas e do Storage, confirmou a ausência do esquema e da RPC de escopo e preservou a importação independente. O ensaio cobre erro antes do commit. A execução da restauração pós-commit continua pendente de escopo e autorização próprios.
