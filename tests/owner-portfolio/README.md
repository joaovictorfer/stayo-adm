# Portal do proprietário · revisão visual isolada

**CONFIRMADO no código** · Entrada de teste fora do roteador. A prévia usa duas unidades, vínculos implícitos e lançamentos fictícios. A data foi fixada em 15/12/2026. Nenhuma unidade simula uma ficha real do piloto. A demonstração carrega apenas arquivos do repositório e, opcionalmente, as duas fontes locais. A política da página proíbe conexões. Não hospedar o arquivo, não colocá-lo em public e não usar as funções de demonstração em rotas.

## Reprodução

Executar na raiz com as dependências do projeto e o Chromium do Playwright disponíveis.

```sh
node tests/owner-portfolio/build.mjs
npx --no-install tsc --noEmit -p tests/owner-portfolio/tsconfig.json
npx --no-install eslint --max-warnings=0 src/components/portal/portfolio tests/owner-portfolio
npx --no-install vitest run src/components/portal/portfolio/calendar.test.ts
npx --no-install playwright test -c tests/owner-portfolio/playwright.config.ts
```

O arquivo abre localmente em `dist/owner-portfolio/Portal-Stayo-Previa.html`. O símbolo quadrado usa a marca de `public/apple-touch-icon.png` no lugar do caminho de hospedagem do StayoLogo apenas neste build. Para incorporar Figtree e Outfit, definir `OWNER_PREVIEW_FONTS` como o diretório local `@fontsource-variable` com os pacotes figtree 5.3.1 e outfit 5.3.1 ou equivalentes e suas licenças. Sem essas fontes a cópia offline usa as fontes do sistema.

## O que verificar

1. A visão geral mostra duas unidades, a próxima movimentação e um acesso ao último demonstrativo. Em Bosque, a nova tentativa simula recuperação dos dias 15 e 16. Sair limpa a tela da prévia. Reabri-la reinicia o exemplo.
2. Comparar por noite, trocar o período, consultar a agenda em lista e abrir a grade individual na data selecionada. Dezembro e janeiro têm exemplos. Ausência de leitura fora do período não significa noite livre.
3. Trocar de imóvel e de competência. O preliminar não tem saldo final. Anual e consolidado exemplificam ausência de publicação. Não há download, envio, criação de bloqueio nem conexão financeira.

## Antes de ligar a dados reais

**BLOQUEADO** · Este exercício não habilita o piloto. A projeção de tela pressupõe autorização no servidor e relógio de referência confiável. A troca local de imóvel, a saída e a nova tentativa não validam autenticação. Nenhum componente aqui autoriza o acesso a um registro.

- Exigir identificação e correspondência oficial de titularidade e imóvel, vínculo e período válidos, ficha operacional e verificação integral de carteira. Reconciliar as pendências de A106, A206 e D306 com revisão independente. Manter #49, #50 e #51 separadas.
- Validar a sessão no servidor a cada leitura. Limpar a área privada ao perder a autorização e antes de retomar em segundo plano. Testar o acesso cruzado, a expiração e a revogação com pessoas distintas.
- Exigir o contrato restrito do Core, com cobertura de reservas e bloqueios por noite e prazos de renovação e expiração em tempo real. Não usar reservas de repasse, o calendário interno ou a API administrativa como substitutos. Conferir fotos antes de qualquer uso externo.
- Entregar primeiro o portfólio e o calendário quando comprovados. Manter os relatórios ocultos via `reports: null` até a validação de cada versão e beneficiário. Os exemplos de composição são textos de teste, sem cálculo ou publicação.
- Aprovação de liberação específica por imóvel. Não fazer deploy desta página de teste. Nenhum DDL, alteração de tráfego ou liberação de conta faz parte desta mudança.
