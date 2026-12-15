# C1.1 · Leituras reais de 15/12/2026

**CONFIRMADO.** As consultas foram executadas separadamente nos editores SQL do Lovable Cloud já abertos no Chrome. O título, o projeto na URL e a presença do editor foram conferidos antes das consultas. Os textos usados foram os SELECTs versionados indicados abaixo. Não houve chamada de RPC de negócio, comando de gravação, abertura de tela operacional, consulta de documentos pessoais, acesso a convites ou execução de blocos pós-instalação. Horários em Brasília. Os dois projetos não compartilham uma única transação.

| Projeto | ID conferido | Fonte exata e recorte |
|---|---|---|
| Stayo Adm | `696b2125-0bf9-4538-8458-05d88fc5e8a2` | [Preflight da PR #51 em 416c0f81](https://github.com/joaovictorfer/stayo-adm/blob/416c0f8116dc608d364e0e273166ae60a77390d0/docs/proposals/c1/preflight-admin.sql), blocos 1 a 4. [Monitor](https://github.com/joaovictorfer/stayo-adm/blob/416c0f8116dc608d364e0e273166ae60a77390d0/docs/proposals/c1/monitor-admin.sql), somente o primeiro SELECT. [Matriz da #50](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/admin-matriz.sql), primeiro SELECT. |
| Stayo App | `75d7c43f-433a-4f45-80da-6ff00330bfc9` | [Core da PR #50 em 9646b4f0](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/core.sql), primeiro e terceiro SELECTs. [Catálogo](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/catalogo.sql), primeiro SELECT. |

**NÃO VERIFICADO.** A segunda consulta da matriz Admin, o segundo SELECT de Core, o cruzamento por hash da reserva e a avaliação integral de FKs, políticas e privilégios não tiveram resultado confirmado. A aba do Admin foi substituída durante o uso e permaneceu em carregamento. A conexão com a aba do Core também se perdeu na última verificação. A revisão nova de [preflight-admin.sql](preflight-admin.sql) e o [monitor atualizado](monitor-admin.sql) foram testados em isolamento. Não atribuir às consultas novas os resultados da versão anterior.

## Fichas e identidade operacional

**CONFIRMADO.** O primeiro preflight do Admin às 01h15 e a matriz às 01h16 mostraram 22 fichas vinculadas, 21 com vínculo e status operacional de operação, 2 elegíveis no escopo identificado e 19 restantes. Cada UUID invertido aparecia uma vez. A matriz incluiu também a IMP-00024, sem vínculo. No Core, o primeiro SELECT às 01h18 trouxe 27 propriedades. Cada par de códigos do piloto era único. Às 01h26, o catálogo indicou PostgreSQL 17.6 e sessão com BYPASSRLS no Core. A conexão admitia escrita. A disciplina de somente leitura foi aplicada limitando os comandos aos SELECTs revisados. Isso não certifica os privilégios da sessão do Admin.

| Ficha | Vínculo agora observado | Identidade de referência no Core | Situação |
|---|---|---|---|
| IMP-00015 | RV-A206 · IMV-00028 | VE-D306 · IMV-00023 · torre D-TREVISO · unidade 306 | Ativa em operação. O Admin traz torre e unidade, mas a matriz não confirmou texto ou registro de condomínio nessa ficha. |
| IMP-00023 | VE-D306 · IMV-00023 | RV-A206 · IMV-00028 · A · 206 | Ativa em operação. Admin e Core coincidem no condomínio normalizado e na unidade. |
| IMP-00024 | Sem vínculo | RV-A106 · IMV-00030 · A · 106 | Em implantação. Preservar sem vínculo. |
| IMP-00007 | UUID sem correspondência entre as 27 linhas retornadas | Investigação separada | `prospect`, `nao_classificado`, sem participação no job. |

**CONFIRMADO.** Os IDs locais e os vínculos das duas primeiras fichas coincidem com o recorte do gerente e os alvos versionados em [containment.sql](containment.sql). RV-A106 corresponde a `179ea1e1-2512-497b-9d3e-05c4c4c15cd8`. As três propriedades estavam ativas no Core. Nenhuma das três tinha vínculo em `owner_properties` visível ou indicação no campo legado de titular. Nenhuma ficha do piloto retornou conta associada, convite, capacidade legada vigente, publicação ou link de workspace vigente nos critérios da consulta Admin. Não inferir titular pela pessoa cadastrada no Admin, pelo nome ou pelo beneficiário.

## Competências em todo o histórico retornado

**CONFIRMADO.** O agrupamento do Admin usou check-in para reserva, vencimento para limpeza e ocorrência para despesa. A última coluna é a distribuição do imóvel para o qual a ficha aponta atualmente. As reservas canceladas do Core são indicadas separadamente.

| Ficha | Competência | Reservas Central | Limpezas pendentes | Despesas do proprietário | Core por check-in |
|---|---|---:|---:|---:|---|
| IMP-00015 | nov/2026 | 1 | 0 | 1 | RV-A206 · 1 |
| IMP-00015 | dez/2026 | 2 | 1 | 0 | RV-A206 · 3, uma cancelada |
| IMP-00015 | jan/2027 | 0 | 1 | 0 | RV-A206 · 0 |
| IMP-00023 | nov/2026 | 1 | 0 | 1 | VE-D306 · 1 |
| IMP-00023 | dez/2026 | 1 | 1 | 0 | VE-D306 · 1 |
| IMP-00023 | jan/2027 | 2 | 2 | 0 | VE-D306 · 2 |
| IMP-00024 | dez/2026 | 0 | 0 | 0 | RV-A106 · 1 |

**CONFIRMADO.** Entre os resultados dessas fichas não apareceram ajustes, equipe ou checklist nas limpezas, baixas registradas ou solicitações de pagamento. A consulta não investiga pagamentos externos. A ausência de publicação ou conta pelo filtro não prova ausência de qualquer forma de acesso.

**INFERIDO.** A distribuição das sete reservas Central é compatível com a inversão relatada, três do A206 e quatro do D306, após distinguir o cancelamento. A correspondência individual exige o [cruzamento pseudonimizado](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/conciliacao.sql) integral. Não usar a coincidência de quantidades como autorização para mover reservas ou despesas.

## Agendador e permissões

**CONFIRMADO.** Às 01h16 o cron estava ativo a cada 15 minutos. Foram observadas 672 execuções SQL concluídas com sucesso e zero com falha SQL nos sete dias anteriores, última conclusão às 01h15min04s. Essa contagem não confirma resultado HTTP, escrituras ou processamento integral por ficha. A C1.1 não mudou o agendamento.

**CONFIRMADO.** Seis rotinas retornaram SECURITY DEFINER e caminho de busca público no Admin. As quatro primeiras abaixo tinham EXECUTE também para anônimo. Nenhuma delas foi invocada neste diagnóstico. As impressões MD5 abaixo identificam o texto observado para comparação, sem servir de certificação de segurança.

| Rotina | Anônimo | Autenticado | Serviço | Impressão do corpo e definição |
|---|---|---|---|---|
| has_admin_role | Sim | Sim | Sim | `895382e29938bf06ee8191128204a5fb` |
| owner_can_access_implementation | Sim | Sim | Sim | `a50727a0a2c7293742fda070eb5b4baa` |
| public_stayo_charge | Sim | Sim | Sim | `c4dee0d38550e0ee8cd1b765aacfbbcf` |
| owner_workspace_resolve | Sim | Sim | Sim | `c0cc8e5fee999994c197eab02bc7173b` |
| owner_workspace_for_account | Não | Sim | Sim | `58150cb7f2a8da6b5fa7e6c114613668` |
| owner_workspace_guest_document | Não | Sim | Sim | `012242c871d2467089a69bc49da96e83` |

**BLOQUEADO.** EXECUTE não demonstra acesso a linhas ou documentos. Antes de qualquer autorização futura, reconferir os corpos, ownership, regras de vínculo, policies, views e permissões de Storage no estado efetivo. A reprodução da baixa invisível ao perfil operations usa políticas versionadas. Não foi comprovada exploração nem movimentação financeira indevida no ambiente real.
