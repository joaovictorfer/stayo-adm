# C1.2 · Acesso a demonstrativos por conta e por link

**CONFIRMADO em código e em isolamento.** Em [fafa23cb](https://github.com/joaovictorfer/stayo-adm/blob/fafa23cb5a7847589a2e9fbc56c6f6380e488759/docs/proposals/c1/privacidade.md), o link válido permitia ao anônimo consultar o mesmo demonstrativo financeiro que a conta. A [nova proposta SQL](containment.sql) reserva os valores à conta verificada. O link serve apenas para orientar a autenticação. Nenhum link real foi consultado ou revogado.

**BLOQUEADO para produção.** Os controles de privacidade abaixo passam a valer já na instalação, inclusive com a contenção desligada. A publicação pelo cliente legado deixa de funcionar e o link antigo deixa de exibir um relatório anônimo. Uma pessoa sem conta vinculada precisará de validação da equipe. A mudança exige decisão gerencial e transição coordenada. Nenhum fluxo de cadastro ou convite foi criado.

## Matriz de autorização

**CONFIRMADO em isolamento.** Os resultados se referem aos demonstrativos de `owner_workspace_links` e às suas RPCs. A retomada operacional mantém a retenção financeira e externa.

| Caminho | Ficha livre com publicação válida | Ficha retida | Segurança e compatibilidade |
|---|---|---|---|
| `owner_workspace_resolve`, cliente anterior | Acesso indisponível | Acesso indisponível | SQL NULL. A rota da main possui mensagem de indisponibilidade. Não há emissão de URL assinada. |
| `owner_workspace_resolve_v12`, anônimo ou autenticado | Apenas `{"authenticationRequired":true}` | Sem sinal de acesso | Exige hash válido, publicação mais recente vigente, vínculo e origem válidos. Sem identificação do imóvel, valores, mídia, datas ou dados de hóspede. |
| Conta com papel titular e vínculo oficial coincidente | Projeção financeira da própria ficha | Sem relatório | Sessão no servidor e `auth.uid()` no SQL. Conta, cadastro ativo e proprietário da publicação devem coincidir com a ficha. |
| Coproprietário | Somente se for o próprio beneficiário publicado com papel confirmado na ficha e na conta | Sem relatório | Vínculo secundário por si só não dá acesso ao demonstrativo de outro beneficiário. Não há rateio nem implementação da etapa 1B. |
| Conta sem vínculo, representante legal, papel inconsistente, titular inativo, ficha não operacional ou identificador oficial divergente | Sem relatório | Sem relatório | Funções de conta anterior e nova usam o mesmo controle na origem. `anon` não tem permissão de execução. |
| Publicação vencida, revogada, com reserva ou evento privado, ausente, ambíguo ou de outra ficha | Sem relatório | Sem relatório | A última versão inválida bloqueia a leitura integral. Não há substituição por versão mais antiga nem recálculo dos valores. |
| `owner_workspace_guest_document` e `revealOwnerGuestCpf` | Sem documento | Sem documento | A RPC rejeita com 42501. O servidor de compatibilidade responde sem ler CPF. |
| Prévia, publicação e compartilhamento administrativos | Exigem perfil permitido e verificação financeira atual | Bloqueados | A função `admin_publish_owner_workspace_v12` confere o destinatário antes de chamar a rotina anterior. A proposta retira dos clientes a execução direta da rotina administrativa antiga. |

**CONFIRMADO no SQL.** A ficha deve estar ativa e em operação, com imóvel oficial e identidade oficial do proprietário compatível com o cadastro local. O papel da conta precisa ser compatível com eventual registro em `implementation_owners`. A conta precisa também passar em `owner_can_access_implementation`. A validação é feita a cada leitura. Quando há retenção, qualquer uma das identificações protegidas basta para recusar o relatório.

**CONFIRMADO no código.** O [servidor](../../../src/lib/owner-workspace.functions.ts) consulta RPCs versionadas e recusa uma resposta de link diferente do sinal mínimo. A ausência da nova RPC gera erro explícito e não tenta a antiga. A [rota do link](../../../src/routes/portal.imovel.$token.tsx) abre o portal autenticado sem transportar o token no redirecionamento. O link não seleciona um imóvel na conta. O usuário escolhe entre os seus próprios imóveis.

**CONFIRMADO no código.** Na [tela de conta](../../../src/routes/portal.inicio.tsx), a lista geral de reservas e o filtro no navegador foram removidos. Também saíram a consulta de imóvel não utilizada, o total consolidado sem escopo confirmado e a estimativa local baseada em reservas genéricas. A [visão geral](../../../src/components/portal/OwnerDashboard.tsx) preserva ações e pendências administrativas. Reservas e financeiro exibem exclusivamente o demonstrativo publicado para a ficha selecionada, com estados de consulta, erro, nova tentativa e indisponibilidade. O demonstrativo é histórico. Não indica ocupação corrente nem autoriza um calendário operacional.

## Minimização e preservação

**CONFIRMADO em isolamento.** A projeção de conta evita nomes livres de imóvel e hóspede, CPF, documentos, notas, dados bancários e títulos livres de eventos. Preserva os valores publicados, períodos, identificadores técnicos e rótulos controlados. Para o servidor anterior, a função de conta legada acrescenta somente as constantes `guestName = "Reserva"` e `cpfMasked = null`. A função nova omite as duas chaves. Nenhuma das funções altera o JSON histórico.

**CONFIRMADO no PostgreSQL isolado.** Novas gravações e alterações de conteúdo precisam coincidir com a projeção permitida, inclusive fora do corte. Uma tentativa direta de gravar notas internas pela função de serviço foi recusada. Revogar ou substituir um link por operação autorizada não requer regravar os campos privados antigos. A restauração estrutural deve preservar a restrição do acesso anônimo e da RPC de documento.

## Evidência reproduzível

- **CONFIRMADO.** `node tests/sql/c1.mjs` em PostgreSQL 17.6 descartável executou os [cenários de acesso](../../../tests/sql/c1-privacy.mjs) antes e após o corte, na desativação pendente e depois da retomada. As verificações incluem anônimo, outra conta, conta sem perfil, vínculo secundário, RPC anterior e atual, auditoria do JSON legado, publicação protegida e operação legítima em outra ficha.
- **CONFIRMADO.** Oito cenários adicionais com rollback sintético verificaram titular inativo, identidade divergente, ficha fora de operação, representante, coproprietário sem comprovação, coproprietário confirmado, revogação e expiração. As funções de conta antiga e nova concordaram em cada caso.
- **CONFIRMADO.** `bunx vitest run src/lib/c1-external.functions.test.ts src/lib/owner-workspace.test.ts` passou 20/20 testes, incluindo os controles do prestador. Os testes usam respostas simuladas e impedem chamadas de rede. Cobrem erros de integração, acesso negado, ausência de fallback legado, minimização das respostas e rejeição de conteúdo adicional pelo link.
- **NÃO VERIFICADO.** A conta sintética exercita os vínculos locais e chaves oficiais simuladas. O ensaio não comprova a titularidade jurídica ou operacional de ninguém no ambiente real. É necessário revalidar a fonte oficial, a vigência, os privilégios, as policies, o Storage e o conteúdo dos artefatos já entregues antes de autorizar acesso.

## Dependências de liberação

**BLOQUEADO.** A autorização para uma conta acessar várias fichas não define cota ou acesso de outro beneficiário a cada demonstrativo. A liberação por beneficiário exige contrato próprio. Este trabalho não habilita compartilhamento financeiro entre pessoas ou leitura genérica do Core. A cobertura não autoriza liberar outras capacidades como `public_stayo_charge`, documentos de implantação ou anexos. Cada uma requer revisão de finalidade, autenticação e escopo próprios.

**INFERIDO.** Uma sessão antiga pode continuar exibindo dados previamente baixados. Um cliente antigo ainda pode ter a consulta genérica de reservas. Exigir a retirada dessas versões e impedir tráfego incompatível antes de liberar o portal. Alterações de ACL ou de projeção não recolhem arquivos já entregues. A retomada operacional, por si só, não libera os acessos externos ou financeiros. Consultar o [plano de recuperação](restauracao.md).
