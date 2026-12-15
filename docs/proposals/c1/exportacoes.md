# C1.2 · Retenção de relatórios e comprovantes

**CONFIRMADO no código e em isolamento.** Em `fafa23cb`, as verificações do download e da consulta de comprovantes usavam o estado operacional. Depois da retomada, esse estado já não incluía as duas fichas. A política de leitura do bucket de comprovantes tampouco consultava a retenção. A [proposta SQL](containment.sql) usa `external_hold` como retenção comum externa e financeira. O retorno operacional não habilita nenhum desses dois usos. Esta revisão não cria uma função de liberação.

## Matriz por estado

**CONFIRMADO em PostgreSQL 17.6 sintético e na aplicação em teste.** O escopo inclui IMP-00015 e IMP-00023 e os IDs derivados. O comportamento de emergência decorre do mesmo estado ativo, com `external_hold` preservado pelo teste de nova suspensão.

| Situação | Sincronização dos alvos | Emissão financeira dos alvos | Demais fichas elegíveis |
|---|---|---|---|
| Instalação inicial desligada | Permitida pelo controle | Conforme perfil e vínculos | Conforme perfil e vínculos |
| Ativação e nova suspensão | Suspensa | Retida | Livres |
| Desativação, antes de retomar | Suspensa | Retida | Livres |
| Retomada operacional aprovada | Permitida pelo controle | Retida | Livres |
| Consulta financeira ausente, indisponível ou inválida | Depende da verificação operacional própria | Emissão indisponível | Emissão indisponível até verificar |
| Pedido de liberação financeira ou externa | Decisão separada | **BLOQUEADO** | Sem mudança por essa decisão |

**CONFIRMADO.** O módulo de repasses permanece em consulta mensal para os alvos retidos, inclusive após a retomada do job. Oculta as ações financeiras e de reimportação desse módulo. Uma seleção mista aponta as fichas a retirar. Não se emite um parcial válido apenas com a parte liberada. As leituras administrativas de registros continuam sujeitas às políticas anteriores.

## Matriz de acesso e evidência

**CONFIRMADO em isolamento, salvo o limite indicado.**

| Caminho | Verificação e efeito | Evidência |
|---|---|---|
| Mensal, anual e consolidado unificado ou separado | Antes de renderizar e antes do primeiro download, a aplicação repete o escopo financeiro e valida o lote inteiro no banco. Inclui ficha sem reservas. Um item retido, divergente ou inacessível impede a saída. | [Download](../../../src/lib/pdf/payout-download.ts), [teste de emissão](../../../src/lib/c1-finance.test.ts) |
| Pedido direto de autorização de PDF | `c1_payout_export_allowed` usa a sessão do solicitante e exige super_admin, admin ou finance. Confere código, status ativo, vínculo Core, IDs de reservas, despesas e baixas da ficha. O comprovante exige solicitação com baixa correspondente e caminho canônico. O pedido leva somente referências. A RPC devolve um booleano. | [Teste SQL por perfil](../../../tests/sql/c1-exports.mjs) |
| Conta de proprietário, usuário inativo, sem perfil, operations, commercial e viewer | Não autorizam a emissão de repasse. Anônimo não recebe EXECUTE. As regras de [acesso do proprietário](privacidade.md) são independentes. | [Teste de perfis](../../../tests/sql/c1-exports.mjs) |
| Contexto Pix, preparação e confirmação de pagamento | `admin_payout_context` recusa os alvos retidos antes de incluir dados do destinatário. A solicitação anterior é resolvida pelo servidor. O bloqueio continua no banco, inclusive para uma chamada direta de preparação ou baixa. | [Servidor](../../../src/lib/payout-payment.functions.ts), [testes integrados](../../../tests/sql/c1.mjs) |
| Comprovante de repasse | A assinatura verifica a função financeira, a origem e o caminho da solicitação. O botão solicita URL atualizada no clique. A política restritiva de SELECT no Storage também filtra a leitura direta com sessão. | [Painel](../../../src/components/admin/PayoutPaymentPanel.tsx), [Storage simulado](../../../tests/sql/c1-exports.mjs) |
| Comprovante de reembolso | O painel deixa de assinar o mês inteiro. A ação resolve despesa, imóvel e tarefa antes de pedir a URL de 60 segundos e repete a verificação antes de abrir. A política de leitura considera também o caminho e o vínculo persistido. | [API](../../../src/lib/api/op-costs-api.ts), [política por objeto](../../../tests/sql/c1-exports.mjs) |
| Cobrança, gateway, envio de despesa VF e cópia no fluxo de Pix | Os chamadores verificam a retenção financeira, inclusive quando a operação volta. O teste do servidor simula gateway, upload e requisições e exige zero efeitos nos casos impedidos. | [Testes](../../../src/lib/c1-finance.test.ts) |
| Histórico do imóvel | A exportação local com possíveis itens financeiros verifica a retenção antes e depois da renderização. | [Caminho conferido no código](../../../src/lib/pdf/property-history-download.ts) |

**CONFIRMADO em isolamento.** O ensaio local usa PostgreSQL, papéis e políticas sintéticos. O comprovante de uma ficha livre continuou legível, com autorização de exportação apesar da retenção do piloto. As linhas adicionais desse teste são revertidas. A assinatura real e os provedores externos não foram acionados. Os testes de download usam renderizadores simulados e registram a autorização e o clique, sem gerar nem enviar documentos reais.

## Cobrança pública fora do portal

**CONFIRMADO no GitHub.** A [rota de cobrança](../../../src/routes/cobranca.$token.tsx) e a [consulta pública](../../../src/lib/charges.functions.ts) têm contrato próprio. A [0072](../../../drizzle/migrations/0072_charge_revision_guard.sql) registra o demonstrativo na publicação. A [0075](../../../drizzle/migrations/0075_stayo_charge_payments.sql) entrega o snapshot quando o hash confere e a cobrança está aberta, vigente e sem revogação. A proposta recusa cobranças atualmente associadas às fichas sob retenção. Nas demais fichas e nas cobranças avulsas, o contrato legado continua permitindo que o portador de link válido consulte destinatário, identificação apresentada do imóvel, itens, quantidades, valores, vencimento, observação pública, situação e método de pagamento sem login. E-mail, notas internas e histórico são suprimidos no contrato examinado.

**INFERIDO.** A observação pública e as descrições podem conter texto pessoal inserido manualmente. A RPC mescla o JSON histórico com substituições pontuais, sem limitar todas as chaves. A ação de vincular da 0072 muda a ficha corrente sem reconstruir o documento publicado. Uma cobrança avulsa ou associada posteriormente a outra ficha pode ter origem histórica diferente. O nome exibido não estabelece a origem.

**NÃO VERIFICADO.** Não foram lidos conteúdos, documentos, tokens, URLs nem cobranças reais. Não há prova de divulgação indevida no ambiente produtivo.

**BLOQUEADO.** Para homologar esse canal, revisar a autorização do pagador na origem, autenticar o acesso a informações financeiras sensíveis, limitar a resposta pública aos campos indispensáveis, validar a procedência imutável do snapshot e rever textos e links históricos. Isso exige decisão própria de compatibilidade e autenticação. Não presumir titular pelo destinatário ou pela capacidade de abrir um link. Nenhuma cobrança de terceiros foi alterada ou revogada.

## Instalação, recuperação e limites

- **CONFIRMADO.** O corpo revisado da [0087](../../../drizzle/migrations/0087_payout_pix_receipts.sql) tem `md5(prosrc)` igual a `4391acd1ddd02d0b888dd52e80c85b57`. A proposta interrompe a instalação se divergir. Usa CREATE OR REPLACE para manter o OID e as ACLs. A impressão identifica o corpo esperado. Também conferir ownership, linguagem, configuração, assinatura, ACLs, grants e RLS. Na restauração usar a definição anteriormente validada conforme o [procedimento](restauracao.md).
- **NÃO VERIFICADO.** A política do Storage foi exercitada na tabela sintética. Links assinados antes do corte, PDFs já baixados, informações copiadas, clientes antigos e operações externas de resultado incerto não são recolhidos por ela. Levantar vencimentos, aguardar as capacidades anteriores expirarem e verificar versões e sessões antes do corte. A chave privilegiada de serviço contorna RLS e não deve assinar comprovantes por caminhos alternativos.
- **CONFIRMADO no código.** Os PDFs locais de repasse continuam estritamente administrativos. Podem conter identificação do hóspede, documento e comprovantes. A autorização valida a origem dos registros usados nos downloads oficiais, sem certificar o conteúdo de textos livres ou de edições locais. Os renderizadores puros de PDF não leem o banco nem concedem acesso. Um administrador que já obteve os dados para auditoria pode copiá-los fora da aplicação.
- **BLOQUEADO.** Nenhum desses arquivos internos está liberado para publicação ou envio ao proprietário. Uma saída externa de PDF exigiria projeção própria sem dados pessoais, autorização de origem e revisão dos anexos. Não usar o fluxo de cópia de e-mail como autorização. Não retomar versões anteriores capazes de emitir sem verificar a retenção.

## Reprodução local

Com as dependências e o ambiente isolado descritos no [relatório principal](README.md), executar a partir da raiz do Admin.

```sh
node tests/sql/c1.mjs
bunx vitest run src/lib/c1-finance.test.ts src/components/admin/operation-review.test.ts src/lib/c1-attachments.test.ts
node tests/ui/c1-review.mjs
```
