# PR #50 · Importação administrativa de titulares · Etapa 1A

> **Atualização de homologação · 14/12/2026 · 1A BLOQUEADA.** O preflight do Stayo Adm foi realizado na homologação posterior à revisão. Foram identificadas duas referências de imóvel cruzadas entre IMP-00023 e IMP-00015. IMP-00024 estava sem vínculo. O E2E completo foi repetido em `d5cdd641` e `main@e1018490`, com 4/12 aprovados em cada versão. A auditoria posterior não conseguiu obter nova leitura dos bancos. Permanecem pendentes a conferência das outras 20 identidades e a apuração dos impactos. Ver [matriz, evidências, consultas e proposta](audit-1a/README.md). As anotações iniciais abaixo são mantidas como histórico.

**14/12/2026 · Proposta em revisão. Aplicação bloqueada.** Sem alteração em banco conectado, produção, Core, autenticação de proprietários ou financeiro. Os arquivos SQL aqui ficam fora dos diretórios de migrations e dos registros automáticos. Não há autorização para aplicá-los.

## O que está confirmado

- Em `e144e33e`, duas requisições podiam ler ausência simultaneamente. O cadastro e o vínculo eram requisições independentes. Até uma falha de atualização depois de uma inserção bem-sucedida podia deixar um cadastro sem ficha.
- [0002](../../supabase/migrations/0002_owner_records.sql) cria `owner_records.core_owner_id` como UUID anulável. O índice de [0082](../../drizzle/migrations/0082_migration.sql) protege o UUID do **imóvel** em `implementation_projects`. Não foi encontrada garantia versionada de unicidade para o UUID da **pessoa** em `owner_records`. Várias fichas devem poder apontar para o mesmo titular.
- A [implementação de origem](https://github.com/joaovictorfer/stayo-adm/blob/b8d8c84d/src/lib/stayo-central/sync.functions.ts), o [contrato da integração](../../src/lib/stayo-central/AGENTS.md) e a ausência de parâmetros de seleção confirmam uma ferramenta administrativa geral. O piloto de três imóveis é um cenário de teste. A homologação desse lote específico continua separada.

## Quem pode importar

A interface anterior exigia simultaneamente acesso a Implantação, Proprietários e Repasses. Só `super_admin` via o botão, embora o servidor aceitasse também `admin`. [Interface](../../src/config/owner-actions.ts) e [servidor](../../src/lib/stayo-central/sync.server.ts) agora usam a mesma lista de importação. O atalho financeiro continua condicionado à rota e à seleção de um imóvel. A permissão financeira não foi ampliada.

| Perfil ativo | Proprietários · importar | Repasses · atalho | Servidor · prévia e confirmação | RLS cadastral · inserir/atualizar pessoa | RLS cadastral · atualizar ficha |
| --- | --- | --- | --- | --- | --- |
| super_admin | Sim | Sim | Sim | Sim | Sim |
| admin | Sim | Não | Sim | Sim | Sim |
| commercial | Não | Não | Não | Sim | Sim |
| operations | Não | Não | Não | Não | Sim |
| finance | Não | Não | Não | Não | Não |
| viewer | Não | Não | Não | Não | Não |
| Sem perfil ativo ou anônimo | Não | Não | Não | Não | Não |

As duas últimas colunas refletem as políticas administrativas de [0002](../../supabase/migrations/0002_owner_records.sql) e [0009](../../supabase/migrations/0009_implementation_projects.sql), sujeitas aos grants e ao catálogo efetivo. CRUD cadastral não autoriza a importação. Não foram alteradas políticas, permissões de edição manual nem a sincronização de reservas nesta correção. A autorização do endpoint não impede escritas independentes já permitidas pela RLS.

1. O middleware valida a sessão. O servidor verifica `has_admin_role` antes de ler fichas ou o APP. [0001](../../supabase/migrations/0001_admin_foundation.sql) usa o perfil ativo de `auth.uid()`. A correção [0020](../../drizzle/migrations/0020_harden_has_admin_role_null.sql) do Drizzle trata ausência como falso. Erro ou resultado diferente de verdadeiro bloqueia.
2. O usuário consulta as fichas, partes e cadastros sob RLS. O servidor escolhe o titular e envia à RPC o ator de `claims.sub`. A entrada do navegador se limita à prévia ou à confirmação com a revisão correspondente.
3. A [RPC proposta](owner-import-v1.sql) usa `SECURITY INVOKER` e só concede execução à credencial de serviço entre os papéis da API. A credencial fica no servidor e pode contornar a RLS. Por isso a função revalida o perfil ativo, imobiliza esse perfil durante a gravação e confere as partes e restrições no banco. Os grants de `anon`, `authenticated` e `PUBLIC` são revogados para a nova função. A ausência da RPC ou uma falha de autorização impede a escrita, sem retorno ao fluxo antigo.

## Escopo e impacto antes de confirmar

- A ação manual lê as fichas de todos os status com `core_property_id IS NOT NULL` visíveis ao operador. O mês, a ficha selecionada em Repasses, a busca e o piloto não filtram a operação. Contagem incompleta ou falha na paginação interrompe a leitura. A completude da carteira real depende da RLS e da resposta do APP.
- A prévia mostra o número de fichas consultadas, pessoas novas distintas, vínculos previstos, fichas inalteradas e pendências. Exibe códigos das fichas elegíveis e links para revisão, sem dados de contato. A confirmação refaz a leitura e compara o resumo SHA-256 dos dados a gravar, ator, data, versões e decisões. Mudança no plano exige nova prévia. Não existe transação distribuída com o APP.
- Só um titular vigente e inequívoco pelo UUID oficial pode ser importado. O novo cadastro nasce como `prospect`, com nome e contatos mínimos. O vínculo só completa campos vazios e o carimbo de atualização da ficha pode avançar. Contatos, documentos e vínculos anteriores são preservados. Nenhum dado de repasse, reserva, beneficiário, convite ou conta é gravado.
- Divergências de titular, partes, cadastros arquivados ou repetidos exigem revisão. Uma conta já vinculada ou convite vigente da ficha ou do titular impede **qualquer complemento**, mesmo havendo `owner_id`. Preencher `core_owner_id` vazio numa ficha ativa também exige revisão porque [a fase do portal legado](../../src/lib/owner-portal-lifecycle.ts) mudaria para operação. Fichas completas e compatíveis ficam inalteradas.
- Há uma transação por ficha. O índice parcial inclui cadastros inativos com UUID e aceita vários nulos. Duas fichas podem disputar a mesma pessoa. A segunda reutiliza o UUID local sem alterar a pessoa. Na mesma ficha, a repetição é inócua. Falha ou veto da atualização após criar o cadastro reverte os dois passos. Se o lote parar, vínculos já confirmados em outras fichas persistem. Em falha de transporte, conferir a nova prévia antes de repetir.
- A construção do índice lê a tabela e pode esperar ou bloquear escritas. Cada confirmação usa locks de linha e `SHARE` em partes, contas e convites para cobrir relações legadas sem FK comprovada. Isso pode atrasar alterações concorrentes nessas três tabelas. O limite de espera por lock é 2 s. Medir impacto e duração antes de autorizar. A proposta não corrige cadastros antigos nem elimina órfãos preexistentes.

## Banco real e condições de revisão · registro histórico anterior ao preflight

**Não verificado.** O acesso ao Lovable Cloud Stayo Adm, projeto `696b2125-0bf9-4538-8458-05d88fc5e8a2`, falhou ao consultar o estado do banco. O projeto de mesmo nome listado pelo conector Supabase separado tem outro identificador técnico e não foi consultado. Ver [baseline do Admin](../STAYO_ADMIN_SCHEMA_BASELINE.md).

1. Confirmar projeto e visibilidade integral antes de ler o [preflight somente leitura](owner-import-preflight.sql). Ele lista metadados e contagens agregadas, sem listar as pessoas. Conferir RLS, grants, funções, triggers, tipos, índices válidos e FKs, inclusive de `implementation_owners`. Contagem sob RLS pode ser parcial.
2. Verificar chaves repetidas e registros excedentes, incluindo inativos, fichas por status e divergências. Esses totais identificam duplicatas históricas ainda presentes. Não permitem afirmar que nunca houve duplicação. Qualquer divergência exige interromper e reconciliar a proposta. Um índice equivalente já presente requer ajustar a proposta antes de promovê-la. Se houver duplicatas, o índice falha sem apagar ou fundir dados.
3. Antes de eventual aprovação, conferir todos os fluxos que gravam a chave, o custo do índice, privilégios da função e os efeitos de triggers. Manter uma única trilha de migration. Aplicação e validação no projeto correto dependem de autorização específica separada.

## Reprodução isolada

- `bun run test`, `bunx tsc --noEmit -p tsconfig.json`, `bun run build` e `bun run lint`. Comparar lint à mesma base e dependências.
- Com Node, a dependência existente `postgres` e PostgreSQL 16 no PATH, rodar `node tests/sql/owner-import.mjs` como usuário sem privilégios. O teste monta uma instância descartável em loopback, com senha efêmera, confere o diretório, cria [tabelas sintéticas](../../tests/sql/owner-import-fixture.sql) e descarta a instância ao sair. Não usa URL de banco do projeto. A suíte testa a consulta de duplicatas, a proposta SQL, permissões de execução e atores, prévia somente leitura, duas sessões com bloqueio comprovado, repetição, divergências, proteção do portal e reversão após inserção. Compara snapshots dos dados anteriores. A simulação não reproduz toda a RLS, os triggers ou o catálogo de produção.
