# C1.3 · Procedência e acesso às cobranças públicas

**BLOQUEADO para aplicação.** A proposta suspende o canal público de cobranças de serviços em todas as fichas, inclusive avulsas. Essa decisão tem alcance mais amplo que a contenção operacional de dois imóveis. Precisa de aprovação específica e de um plano para os pagamentos pendentes antes de instalar. O efeito começa com a instalação das barreiras de banco e aplicação, independentemente da ativação do par. A retomada do job não reabre o canal.

## O que permite atribuir uma cobrança

**CONFIRMADO no código.** A [0071](../../../drizzle/migrations/0071_stayo_charges.sql) armazena o ID da cobrança, a ficha corrente, o documento publicado, o histórico e o estado do link. Na [0072](../../../drizzle/migrations/0072_charge_revision_guard.sql), a publicação grava o ID **da cobrança** e rótulos do imóvel. O documento padrão omite o ID original da implantação. A ação de vínculo altera a ficha corrente e registra o destino ou a condição avulsa, sem recriar o documento. A lista de eventos pode omitir a ficha de origem. Um evento de vínculo também pode repetir o destino anterior.

**CONFIRMADO no código.** A [0075](../../../drizzle/migrations/0075_stayo_charge_payments.sql) permite obter o documento e o estado de pagamento por hash vigente. A proposta anterior da C1 filtrava apenas a ficha corrente quando havia retenção. O servidor anterior também tinha dois caminhos com chave de serviço para iniciar ou consultar pagamentos diretamente por token. Impedir a leitura na RPC pública, por si só, deixaria esses caminhos disponíveis.

**INFERIDO.** Uma cobrança atualmente avulsa ou ligada a outro cadastro pode conter informação do piloto. A referência atual, o nome, o destinatário e os textos livres são insuficientes para atribuir o documento publicado. Nem o titular atual da ficha é necessariamente o pagador autorizado.

## Como medir sem abrir links

**CONFIRMADO em isolamento.** O [SELECT de pré-instalação](preflight-charges13.sql) só consulta o catálogo de permissões e as tabelas de implantação, cobranças e tentativas de pagamento. O resultado agrupa todas as cobranças, inclusive sem vínculo e fora do piloto, sem devolver identificadores individuais, textos livres, hashes, dados pessoais ou valores.

1. Confirmar projeto, [identidades dos imóveis](preflight-admin.sql) e leitura integral. Se houver erro, divergência de identidade ou `visible=false`, interromper a interpretação. O horário é o do início da consulta no banco. O relatório deve identificar também o commit do arquivo.
2. Conferir a soma de `charges` contra `total_charges`, repetido em cada linha. Total zero com visibilidade integral retorna uma linha sem grupo. Não somar totais repetidos.
3. Separar ficha corrente, códigos do piloto identificados no destino de eventos de vínculo e referências explícitas no documento. A chave `reassignment_recorded` indica ao menos um evento desse tipo. `link_after_publish` considera a ordem dos eventos. `unparsed_link` alerta para formatos incompletos. Um histórico sem evidência suficiente continua inconclusivo, inclusive quando a lista de códigos é vazia.
4. Separar estados de vigência e somar `potentially_readable`. O indicador exige estado aberto, ausência de revogação, expiração futura, hash de comprimento compatível e documento presente. É uma estimativa de elegibilidade da RPC legada. Não certifica existência do token original, trânsito do link, acesso, recebimento de dinheiro ou implantação dessa versão. `charges_with_pending_payment` conta cobranças com tentativa pendente uma vez por cobrança, inclusive se o link tiver vencido. A vigência de uma ordem no provedor é uma conferência separada.

**CONFIRMADO em leitura.** A [conferência real](evidencias13.md) encontrou duas cobranças avulsas, uma vigente, ambas sem origem comprovada. A leitura complementar [W2](preflight-window13.sql) não encontrou uma referência conclusiva no rascunho ou na auditoria. As quantidades abaixo são sintéticas. **NÃO VERIFICADO** qualquer acesso real ao conteúdo.

## Proteção proposta e consequências

| Caminho | CONFIRMADO no código da proposta |
|---|---|
| [Página de cobrança](../../../src/routes/cobranca.$token.tsx) | Exibe indisponibilidade explícita, sem consultar token, carregar documento em cache ou iniciar consultas periódicas. |
| [Servidor de cobrança](../../../src/lib/charges.functions.ts) | Nega a leitura pública e interrompe publicação e renovação antes da emissão de link. Conserva a consulta e os rascunhos administrativos conforme as regras existentes. |
| [Início e consulta de pagamento](../../../src/lib/charge-payments.functions.ts) | Recusam a requisição antes de consultar a base com privilégio de serviço, fornecer QR ou checkout, pesquisar ordens ou contatar o gateway. A atualização automática pelo painel público também fica indisponível. |
| [SQL proposto](containment.sql) | Retira EXECUTE de PUBLIC, anon, authenticated e service_role apenas na RPC de leitura por hash. O próprio corpo recusa a leitura. O gatilho impede abrir ou renovar links nas cobranças, inclusive por RPC administrativa antiga. Preserva documentos e tokens anteriores. |
| Leitura administrativa | Financeiro autorizado continua podendo consultar as cobranças. Os vetos seletivos existentes continuam valendo para as operações administrativas do par. |

**BLOQUEADO.** Antes de qualquer janela, identificar e isolar todos os servidores anteriores de cobrança e pagamentos. Drenar chamadas já iniciadas e conciliar as ordens pendentes por procedimento autorizado. O papel de serviço dos servidores anteriores pode ler as tabelas diretamente. Um cliente antigo também pode já ter recebido dados ou meios de pagamento. A proposta não recolhe cópias nem cancela ordens externas. Reverter somente o servidor pode reexpor esse caminho. Em falha parcial, manter o canal isolado, preservar as barreiras e restaurar a versão compatível. Não restaurar a RPC legada para recuperar disponibilidade.

**BLOQUEADO para reabertura.** Decidir como autenticar o pagador, identificar a pessoa autorizada ao documento e comprovar o vínculo na origem, inclusive para cobranças avulsas e legadas. A solução deve registrar a identidade de origem de cada versão, verificar autorização também no início e na consulta do pagamento, limitar a resposta e tratar documentos antigos inconclusivos com revisão individual. Um login genérico ou o token do link são insuficientes. Esse redesenho não foi implementado nesta fase.

## Evidência reproduzível

**CONFIRMADO em PostgreSQL 17.6 descartável.** O [ensaio dirigido](../../../tests/sql/c1-charges13.mjs) criou nove cobranças sintéticas. Cinco documentos eram legíveis pelo papel anônimo antes da instalação. Havia ainda um rascunho, uma expiração, uma revogação e um cancelamento. Um documento foi vinculado depois da publicação e deslocado para outra ficha. Outro passou pelo piloto e voltou à condição avulsa. O SELECT identificou ambos no histórico, sem atribuir conteúdo por inferência. A execução com RLS ativa sinalizou leitura parcial e suprimiu totais.

**CONFIRMADO em isolamento.** Após instalar apenas a C1, após ativar e após retomar, nenhum dos cinco documentos foi devolvido pela RPC. Também houve negação com hash inexistente. A listagem administrativa manteve as nove cobranças e a impressão do conjunto completo permaneceu idêntica. Foram recusadas publicação, renovação e alteração direta do hash. Os [testes do servidor](../../../src/lib/c1-finance.test.ts) exercitam as três funções públicas e a emissão bloqueada, com transporte simulado e nenhuma requisição externa.

Na raiz do Admin, com as dependências locais e o PostgreSQL de teste no PATH, executar em ambiente isolado.

```sh
node tests/sql/c1-charges13.mjs
node_modules/.bin/vitest run src/lib/c1-finance.test.ts
```
