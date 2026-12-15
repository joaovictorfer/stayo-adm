# C1.3 · Escopo e impacto sobre demonstrativos

**CONFIRMADO no banco real.** Ver a [matriz datada de reservas e contas por código](evidencias13.md). A última seção deste documento usa exclusivamente o conjunto sintético. Revalidar visibilidade e vigência antes de qualquer intervenção.

**CONFIRMADO no código.** A elegibilidade do job usa operação e vínculo de imóvel. A autorização para ler um demonstrativo inclui outros requisitos, já com a C1 instalada e desligada. A quantidade de fichas livres no job não informa quantas contas manterão acesso.

## Procedimento de leitura anterior à instalação

**BLOQUEADO se faltar uma verificação.** Confirmar no painel Stayo Adm, projeto `696b2125-0bf9-4538-8458-05d88fc5e8a2`, antes de executar os quatro SELECTs do [preflight de escopo](preflight-scope13.sql). Registrar projeto, commit, horário com fuso por bloco e linhas retornadas. Não alterar a sessão. Nenhum bloco exige instalação da C1 ou importação. A coluna `transaction_read_only` informa o modo da conexão. Os SELECTs não a tornam incapaz de gravar.

1. **S0** exige `visible_all=true` nas 28 tabelas e nenhuma relação ausente ou restrita. Verifica tipo, USAGE, SELECT e RLS efetiva da sessão. Interromper diante de erro, resultado incompleto ou conexão diferente entre consultas. Conferir também o [catálogo](preflight-catalog13.sql) e a correspondência dos corpos de 0008 e 0099. Privilégio de leitura integral não comprova o projeto ou a atualidade dos registros.
2. **S1** complementa os blocos 1 a 3 de [preflight-admin.sql](preflight-admin.sql). Exigir `exact_inversion`, `a106_unlinked` e `imp07_outside` verdadeiros, dois alvos, nenhum terceiro e zero nas três últimas colunas. Estas conferem capacidades legadas vigentes, contas com objetos sem ficha e anexos sem metadado. Analisar diferenças no total de elegíveis sem congelar o histórico como premissa. Essas condições não dispensam a conferência de versão no corte.
3. **S2** confere por reserva todas as competências, inclusive vínculos externos à ficha por tarefa, ajuste ou publicação. Verificar `rows_in_scope`, a cardinalidade do bloco 2 do preflight anterior e referências cruzadas. Resultado vazio exige conferir se há zero reservas no outro levantamento. O número local só ordena esta leitura. Meses de baixa, solicitação e despesa são contexto da ficha e se repetem entre reservas. Não somar essas colunas, associar despesa à reserva ou inferir pagamento.
4. **S3** retorna uma linha por ficha, inclusive quando não há publicação, e uma linha TOTAL. Exigir o número de fichas de S1 mais um, sem códigos nulos ou repetidos. Examinar cada perda antes de prosseguir. Repetir a conferência se a sessão, o conjunto ou a vigência mudar. Os blocos separados não compartilham um único instante de observação.

**CONFIRMADO no cotejo de 15/12/2026.** Somente no Stayo App `75d7c43f-433a-4f45-80da-6ff00330bfc9`, com visibilidade integral, usar o bloco B de [conciliacao.sql em 9646b4f0](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/conciliacao.sql) tal como versionado, com lista vazia. Confrontar S2 pela chave SHA-256 do UUID Central, exigir unicidade dos dois lados e conferir imóvel, competências, exclusão da projeção financeira, cancelamento, bloqueio e fusão. Uma reserva local sem chave não é conciliável por esse método. Uma linha sem correspondência requer nova investigação. Registrar apenas contagens por código, competência e divergência. Nenhuma chave ou saída bruta vai ao GitHub. Ausência na API administrativa, inclusive por `finance_excluded`, não prova exclusão física.

## Como ler S3

**CONFIRMADO no SQL versionado.** O cálculo projeta elegibilidade de autorização para uma conta com sessão válida. Não acessa dados por token, não executa RPC e não concede acesso.

| Indicador | Interpretação |
|---|---|
| `registered_accounts`, `linked_accounts` | Todas as contas e as vinculadas por ficha ou participação. TOTAL deduplica uma conta com vários imóveis. |
| `identity_state`, `account_identity_ok`, `live_identity_ok` | Cadastro do beneficiário principal, identidade oficial coincidente, não nula e única. Conta ou publicação vigente de outro beneficiário não satisfaz esse vínculo. |
| `recipient_ok` | Exige também ficha ativa em operação, imóvel vinculado, titular ativo e papel compatível. Pode não haver publicação. |
| `publications`, `live_versions`, `legacy_link_candidates` | Todas as versões, versões não revogadas e não vencidas, subconjunto ainda do titular atual. Após instalar, nenhum link público entrega os valores. Não comprova que o link era conhecido ou utilizado. |
| `legacy_accounts`, `off_accounts`, `hold_accounts` | Contas com demonstrativo possível pela regra 0099, pela C1 desligada e com retenção externa, respectivamente. A última coluna também vale na retomada operacional se os demais dados não mudarem. |
| `publications_legacy`, `publications_off`, `publications_hold` | Quantidade de fichas com uma versão selecionável por pelo menos uma conta. C1 considera a mais recente por data e ID, sem recuperar a anterior quando inválida. |
| `last_untraceable` | Última versão vigente do titular cuja origem, formato de listas, reservas ou eventos não passam na verificação. |
| `accounts_losing_any_*`, `accounts_losing_all_*` | Contas que perderiam ao menos um ou todos os demonstrativos elegíveis anteriormente. A nova regra é subconjunto da anterior. |
| `lost_pairs_off`, `lost_pairs_identity_only`, `extra_pairs_held` | Pares conta–ficha perdidos na instalação, subconjunto perdido apenas pela identidade oficial e perdas adicionais pelo corte. |

**INFERIDO.** O impacto projetado só vale se os contratos, as FKs e a visibilidade forem os esperados. As contagens de elegibilidade são um limite superior. Sessão, bloqueio de usuário no Auth, conversão de datas ou números do JSON, validação final do servidor e roteamento podem restringir o acesso. Não concluir que alguém viu os valores. Não preencher identidade por analogia ou flexibilizar autorização.

## Ensaio sintético

**CONFIRMADO em PostgreSQL 17.6 isolado.** O [ensaio de escopo](../../../tests/sql/c1-scope13.mjs) comparou a projeção com as RPCs de conta em 23 fichas e duas contas sintéticas. Houve oito pares autorizados pelo contrato anterior, três após a instalação sem ativação e dois após retenção, com igualdade por código. Também conferiu o leitor restrito, identidade ausente e divergente, uma publicação cruzada, sete chaves e cinco limpezas. Não instalou a importação de proprietários.

```sh
node tests/sql/c1-scope13.mjs
```
