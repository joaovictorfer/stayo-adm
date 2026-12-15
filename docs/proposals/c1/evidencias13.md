# C1.3 · Leituras reais e comparação com o laboratório

15/12/2026 · Brasília (UTC−3) · [PR #51](https://github.com/joaovictorfer/stayo-adm/pull/51)

**CONFIRMADO.** O conector Lovable devolveu erro interno MCP `-32603` em get_project nos dois destinos e get_database_status no Admin. A sessão autenticada do navegador permitiu acesso por Database → Manage → SQL editor. Títulos e IDs conferidos antes das consultas, prévias limitadas a login ou configurações. A leitura de negócio ocorreu por SELECTs avulsos do GitHub. Os dois editores admitem escrita (`transaction_read_only=off`). Não houve aplicação de SQL mutável, execução do verificador pós-instalação no alvo, abertura de convite, link financeiro ou tela de sincronização. A impressão de uma reserva só serviu para o cotejo transitório. Não copiar resultados brutos, chaves ou dados pessoais para a PR.

## Identidade e versões

| Projeto conferido | CONFIRMADO em GitHub e em Desenvolvimento → Git → GitHub | Publicação |
|---|---|---|
| [Stayo Adm](https://lovable.dev/projects/696b2125-0bf9-4538-8458-05d88fc5e8a2) · 696b2125-0bf9-4538-8458-05d88fc5e8a2 | joaovictorfer/stayo-adm · Connected · main [e1018490](https://github.com/joaovictorfer/stayo-adm/tree/e10184905c807ee7f941e59423ba8c401e231cc9). O painel indicava sincronismo. | **CONFIRMADO** o marcador de publicação de 10/12 às 17h05, o domínio adm.stayogramado.com.br, duas associações de domínio e o aviso de alterações não publicadas. **INFERIDO** alinhamento com e1018490 pela descrição e minuto do commit. |
| [Stayo App](https://lovable.dev/projects/75d7c43f-433a-4f45-80da-6ff00330bfc9) · 75d7c43f-433a-4f45-80da-6ff00330bfc9 | joaovictorfer/stayoapp · Connected · main [bc609614](https://github.com/joaovictorfer/stayoapp/tree/bc609614819efb3a243b2d47319859ebd87ae792). O painel indicava sincronismo. | **NÃO VERIFICADO** o artefato efetivamente servido. O repositório com ponto é acervo anterior e permaneceu intocado. |

**NÃO VERIFICADO.** Não foi possível ligar o SHA de produção dos dois projetos a cada instância, job ou requisição. Nenhuma conclusão depende de presumir que a branch conectada foi publicada. A #51 está fora da branch conectada. A conferência é anterior a qualquer mudança de produção.

## Consultas e limites da amostra

**CONFIRMADO.** PostgreSQL 17.6 nos dois destinos. As horas abaixo identificam o início da instrução quando a própria consulta traz horário. Os outros blocos foram intercalados na janela das 07h37 às 07h47. Não há snapshot transacional conjunto. A execução natural de 07h45 ocorreu durante a auditoria. Os números descrevem as leituras datadas e devem ser atualizados antes da janela.

| Fonte exata e blocos | Visibilidade e momento |
|---|---|
| Admin [catálogo de 463a480b](https://github.com/joaovictorfer/stayo-adm/blob/463a480bf60416abbc1104ce38830a4e738f0166/docs/proposals/c1/preflight-catalog13.sql) · C13.1–6 | 07h37min31s primário, estatísticas completas. 39/39 relações visíveis sem filtro da sessão. Cron e fila integrais. |
| Admin [escopo de 463a480b](https://github.com/joaovictorfer/stayo-adm/blob/463a480bf60416abbc1104ce38830a4e738f0166/docs/proposals/c1/preflight-scope13.sql) · S0–3 | 07h37min52s, 28/28 relações legíveis, nenhuma restrita. S1 às 07h38min15s, S2 às 07h38min21s e S3 às 07h38min45s. |
| Admin [preflight de 463a480b](https://github.com/joaovictorfer/stayo-adm/blob/463a480bf60416abbc1104ce38830a4e738f0166/docs/proposals/c1/preflight-admin.sql) · 1–3 | Identidades às 07h41min43s, competências e exposição. Os blocos 4–5 foram cobertos pelo inventário ampliado C13.2–3. |
| Admin [cobranças de 463a480b](https://github.com/joaovictorfer/stayo-adm/blob/463a480bf60416abbc1104ce38830a4e738f0166/docs/proposals/c1/preflight-charges13.sql) e [janela de 92f0a305](https://github.com/joaovictorfer/stayo-adm/blob/92f0a305cb88a3993b3a1526def7df0cf36995b2/docs/proposals/c1/preflight-window13.sql) · W1–2 | 07h39min10s e 07h46min36s–49s. Cobranças, pagamentos e audit_logs sem filtro do leitor. |
| Core [catálogo de 9646b4f0](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/catalogo.sql) · 1–2 e [conciliação](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/conciliacao.sql) · B sem parâmetros | 07h37min33s sessão com BYPASSRLS. As cinco relações esperadas do Core visíveis e sem RLS efetiva para esse leitor. Nove de nove chaves distintas no conjunto do piloto. |

## Perímetro, reservas e dependências

**CONFIRMADO.** Das 31 fichas, 22 têm imóvel Core e 21 também têm operational_status de operação. Os dois IDs locais, os códigos e os dois UUIDs invertidos coincidiram integralmente com [os alvos](preflight-scope13.sql). Nenhum terceiro atingido. Dois elegíveis seriam retirados e 19 permaneceriam no job. A produção não foi contida. IMP-00024 segue sem vínculo, em implantação. IMP-00007 permanece prospecto, não classificada, fora da seleção. O conjunto das sete chaves distintas do Admin teve uma correspondência por chave no Core. Os meses de entrada e saída conferiram, sem bloqueio, cancelamento, marca financeira exclusiva, finance_excluded ou fusão nessas sete linhas.

| Ordem temporária de S2 | Ficha Admin | Imóvel Core da reserva | Entrada → saída | Limpeza pendente |
|---|---|---|---|---|
| 1 | IMP-00015 · VE-D306 | RV-A206 | nov/26 → nov/26 | — |
| 2 | IMP-00015 · VE-D306 | RV-A206 | dez/26 → jan/27 | jan/27 |
| 3 | IMP-00015 · VE-D306 | RV-A206 | dez/26 → dez/26 | dez/26 |
| 4 | IMP-00023 · RV-A206 | VE-D306 | nov/26 → nov/26 | — |
| 5 | IMP-00023 · RV-A206 | VE-D306 | dez/26 → dez/26 | dez/26 |
| 6 | IMP-00023 · RV-A206 | VE-D306 | jan/27 → jan/27 | jan/27 |
| 7 | IMP-00023 · RV-A206 | VE-D306 | jan/27 → jan/27 | jan/27 |

**CONFIRMADO.** Cinco limpezas, duas em dezembro e três em janeiro. Sem equipe, checklist, despesa de tarefa, ajuste, valor manual, preparação ou versão publicada vinculada às sete linhas. Uma despesa atribuída ao proprietário em novembro por ficha invertida, sem imputação a reserva individual. Não apareceram baixas ou solicitações de repasse do piloto. Os dois registros adicionais do Core correspondem a uma reserva de RV-A106 de dezembro a janeiro e a um cancelamento de RV-A206 em dezembro. Não se conclui ausência em todas as demais fichas por esse cotejo. O [contrato administrativo](integridade.md) pode omitir finance_excluded mesmo quando a linha física existe.

## Disponibilidade dos demonstrativos

**CONFIRMADO em S3.** 31 códigos mais TOTAL, sem duplicação de códigos. Cinco contas registradas, três associadas por titular direto ou participação. Duas sem associação nesse critério. Há 22 fichas com identidade oficial ausente em pelo menos um lado e nove sem cadastro principal resolvido. Nenhuma apresentou identidade oficial coincidente. Duas versões publicadas no histórico, nenhuma vigente. Zero pares conta–ficha elegíveis a demonstrativo na leitura anterior, zero com instalação desligada e zero com retenção. Perda incremental projetada de demonstrativos vigentes igual a zero. As contas continuam existindo. A disponibilidade futura exige autorização e identidade comprovada.

| Código administrativo | Contas associadas | Publicações / vigentes | Elegíveis anterior / desligada / retida |
|---|---:|---:|---:|
| IMP-00009 | 1 | 0 / 0 | 0 / 0 / 0 |
| IMP-00019 | 0 | 2 / 0 | 0 / 0 / 0 |
| IMP-00037 | 1 | 0 / 0 | 0 / 0 / 0 |
| IMP-00039 | 1 | 0 / 0 | 0 / 0 / 0 |
| IMP-00015, IMP-00023, IMP-00024, individualmente | 0 | 0 / 0 | 0 / 0 / 0 |
| Outros 24 códigos, inclusive IMP-00007 | 0 | 0 / 0 | 0 / 0 / 0 |

**CONFIRMADO.** O piloto também não retornou convites, links de workspace ou capacidades legadas vigentes. S1 não identificou contas do par com objetos sem ficha ou arquivos sem metadados no recorte. **NÃO VERIFICADO** login, entrega de arquivo anterior, vigência de credenciais fora da base e existência de outras cópias. Não inferir titularidade nem importar para ampliar cobertura.

## Cobranças fora do portal

**CONFIRMADO.** Duas avulsas com documento, uma vencida e outra vigente. A vigente possui evento de vínculo posterior à publicação. Nenhuma tinha referência conclusiva ao ID de origem no documento ou no rascunho. Nenhum destino do histórico reconhecido como piloto. Nenhuma coincidência de pessoa pelos IDs testados, tentativa pendente na tabela consultada ou evento de auditoria por ID da cobrança ou pelas combinações de chaves examinadas em W2. Não houve consulta de textos de identificação nem abertura do link.

**INFERIDO.** Uma cobrança satisfaz os critérios de leitura do contrato legado por quem tenha o token. **NÃO VERIFICADO** vínculo original de ambas, se houve troca efetiva de destino, posse da chave, acesso, pagamento ou ordens em provedor. **BLOQUEADO** o canal sem identidade e autorização na origem. A [proposta de proteção](cobrancas13.md) impediria consulta e início/consulta de pagamento por link em todas as fichas, incluindo a avulsa vigente, além de novas emissões e renovações. Esse alcance requer decisão expressa.

## Agendamento e tráfego

**CONFIRMADO.** Às 07h39min20s havia um agendamento ativo a cada 15 minutos, com referência ao caminho esperado. 672 execuções SQL em sete dias, 672 sucessos, nenhuma falha ou execução inacabada. Última naquele SELECT às 07h30, término 07h30min04s. Nos logs de servidor filtrados por sync-reservations, cinco eventos distintos de POST no domínio do projeto do Admin retornaram HTTP 200, às 06h45, 07h00, 07h15, 07h30 e 07h45. O detalhe das 07h30 trazia outcome ok e status 200, sem versão do handler ou contagem por ficha. A [comparação de handlers](catalogo13.md) é de código. **NÃO VERIFICADO** o processamento integral, inclusive dos 19 imóveis restantes. No ensaio o handler legado retornou 200 mesmo com falhas parciais.

**CONFIRMADO.** Às 07h41min28s, sem outra transação de cliente observada, sessão opaca, transação preparada, escritor potencial ou espera. Às 07h41min34s, fila pg_net sem pedido correspondente. **NÃO VERIFICADO** o esgotamento de requisições fora do banco, respostas em trânsito, origens paralelas, trabalhos distribuídos e clientes antigos. Uma fila vazia em um instante não certifica a janela.
