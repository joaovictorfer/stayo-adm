# C1.1 · Proteção externa por conta e por link

**CONFIRMADO em código e isolamento.** O relatório publicado deve preservar os valores da competência, sem divulgar a identidade do hóspede. A retenção de acessos externos é independente da retomada das rotinas de operação. A proposta está em revisão. Não foi aplicada em banco real.

## Antes e depois

| Caminho | Situação em 416c0f81 | Tratamento da C1.1 |
|---|---|---|
| `ownerReservationProjection` e `buildWorkspace` | A prévia carregava nome e CPF. A publicação levava nome, parte do CPF e um indicador de pendência de identidade. | A consulta para montar o portal não busca campos pessoais. A projeção mantém períodos, canal controlado, código técnico no padrão RSV numérico e a divisão financeira. Texto não reconhecido recebe os rótulos “Reserva” ou “outro”. |
| `publishOwnerWorkspace` e `OwnerWorkspace` | A comparação com os dados atuais ocorria somente com a contenção ligada. Era possível buscar pelo hóspede e solicitar o CPF. | O servidor reconstrói a prévia nos dois estados. A equipe pode omitir eventos antes de publicar. Títulos livres de eventos ficam na revisão interna. A saída usa categoria, dia e situação. A busca usa código, canal ou data. A ação de consulta a documento foi retirada. |
| `revealOwnerGuestCpf` e `owner_workspace_guest_document` | O servidor consultava a RPC que podia devolver o documento completo a titular ou coproprietário autenticado mediante link válido e reserva publicada. | O endpoint de compatibilidade responde sem conteúdo pessoal e não consulta a RPC. A RPC proposta nega a operação com código 42501 sem ler o documento, inclusive com a contenção desligada. Não há nova permissão. |
| `owner_workspace_resolve` e `owner_workspace_for_account` | A resposta podia devolver o JSON completo. Uma origem removida podia deixar passar uma publicação de outra ficha durante a contenção. | Ambas usam `c1.public_snapshot` com campos permitidos e `c1.snapshot_allowed` para verificar a origem. A conta precisa de vínculo, papel permitido e publicação mais recente válida. O link exige capacidade vigente e correspondência do titular da ficha. Omitir uma reserva poderia distorcer o total. Por isso, uma referência sem prova de origem torna o relatório inteiro indisponível ao leitor externo. |
| `my-day.functions.ts` e leituras do proprietário | Consultavam o estado operacional, que podia voltar a permitir acesso ao desligar a contenção. | O servidor consulta `c1_external_scope`, restrito ao papel de serviço. O bloqueio dos alvos permanece após a desativação e a retomada operacional. Links de prestador permanecem sujeitos também à validação da equipe e da tarefa. |

**CONFIRMADO em isolamento.** A verificação de origem rejeita reserva ou evento de outra ficha, ausente, com chave inválida, duplicada entre fontes ou sem elegibilidade para divulgação. Essa validação e a projeção de privacidade também operam quando a chave seletiva está desligada. Não há alteração retroativa do JSON, dos valores, do proprietário, da vigência ou da revogação. As antigas publicações de fichas livres continuam acessíveis quando as referências são válidas. A instalação por si só pode impedir a leitura de um relatório antigo inconclusivo e alterar o texto exibido em relatórios válidos.

## Evidência reproduzível

**CONFIRMADO em PostgreSQL 17.6 isolado.** O [cenário de privacidade](../../../tests/sql/c1-privacy.mjs) é carregado pelo [executor de testes](../../../tests/sql/c1.mjs). Os exemplos históricos foram construídos antes de instalar a proposta no banco temporário. São cenários adicionais aos do job. Nenhum identificador de acesso real foi utilizado.

| Cenário sintético | Comportamento verificado |
|---|---|
| Fichas livres com reserva ou evento do piloto | Conta e link sem relatório. |
| Reserva ou evento existente ao publicar e removido depois | Conta e link sem relatório. A conta não recebe uma versão anterior em substituição à versão inconclusiva. |
| Ficha livre com evento próprio divulgado | Conta e link recebem projeções iguais, sem texto livre do evento nem campos pessoais antigos. |
| Acesso ao piloto pela própria conta ou pelo link | Antes do corte, somente projeção sem identificação, com valor preservado. Durante a contenção, desativação pendente e retomada, acesso externo retido. O JSON sintético original permanece intacto. |
| Evento privado, referência ambígua, chave ausente ou inválida | Verificação de origem recusada. |
| Link sintético revogado ou expirado, conta sem vínculo, leitura direta de snapshots pela conta | Acesso negado ou nenhuma linha visível. |
| Chamada direta da RPC de documento por conta, anônimo, administrador e usuário sem perfil | Negada. Sem leitura de documento. |

**CONFIRMADO em testes de aplicação.** [Projeção financeira](../../../src/lib/owner-workspace.test.ts) e [leituras externas](../../../src/lib/c1-external.functions.test.ts) cobrem a minimização de campos, a preservação de totais, a recusa de conteúdo alterado, o bloqueio de assinatura de capa ou envio de foto, a indisponibilidade do escopo e a separação entre operação liberada e acesso retido. As chamadas externas são simuladas.

## Condições para liberar o portal

**BLOQUEADO.** Não liberar o portal nem retirar a retenção externa com base nesses testes. Uma eventual restauração das definições anteriores precisa preservar o bloqueio da consulta de documentos e a minimização de dados. A C1.1 não contém uma liberação automática de acesso externo.

1. **NÃO VERIFICADO em produção.** Conferir catálogo, ACLs, políticas efetivas, funções definidoras e versões de servidor e cliente. Identificar publicações inconclusivas com contagens e referências técnicas sanitizadas. Não copiar o conteúdo integral, tokens ou documentos para a auditoria. Revalidar titularidade, escopo, vigência e histórico antes de qualquer nova autorização.
2. **CONFIRMADO no código.** A tela de conta também usa `reservationsListQuery()` sem imóvel no pedido e filtra o array no navegador. Em `core-client.ts`, o adaptador simulado devolve uma lista vazia e existe um cliente genérico configurável. **NÃO VERIFICADO** qual está publicado. Antes de usar dados reais nesse caminho, substituí-lo pelo contrato específico autenticado no servidor, limitado aos imóveis autorizados e com projeção mínima. Não disponibilizar credenciais da integração ao navegador.
3. **INFERIDO.** Revisar separadamente PDFs administrativos, anexos, imagens, nomes de imóveis e histórico livre. Um dado pessoal pode ter sido copiado em um campo que não deveria contê-lo. A projeção por campos não classifica conteúdo livre nem recolhe arquivos já entregues. Exigir revisão dos títulos e mídias antes de permitir texto livre ou referências adicionais no portal.
4. **BLOQUEADO até novo parecer.** Separar os controles permanentes de privacidade da instalação temporária, definir retenção e descarte de snapshots antigos, revisar autorizações de leitura e testar contas com vários imóveis, acessos cruzados, links antigos e sessões abertas em ambiente integrado. Uma exposição já entregue exige avaliação própria. A reversão estrutural não deve restaurar o comportamento legado de divulgação.

Consulte também o [plano de reversão e retomada](restauracao.md).
