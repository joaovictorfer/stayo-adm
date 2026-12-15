# C1.1 · Diagnóstico da proposta comercial v1

15/12/2026 · Execução local isolada com dados fictícios

**CONFIRMADO.** A primeira execução da C1.1 reprovou por tempo excedido ao procurar “Versão 1”. O registro de erro já mostra “Versão 1” e o item “Setup inicial”. As duas execuções seguintes passaram, incluindo as asserções de ausência do conteúdo da v2. A falha continua aberta. O material coletado não demonstra troca de versões.

## Comparação

**CONFIRMADO.** A base foi `e1018490`. A cópia de trabalho da C1.1 continha as alterações corretivas sobre `416c0f81`, antes do commit. Os hashes SHA-256 coincidiam nas duas árvores para o teste, o helper, a configuração Playwright, a rota da proposta, o componente de portal e o adaptador de armazenamento local.

| Versão | Resultado | Duração por tentativa | Tempo da primeira asserção por tentativa |
|---|---|---|---|
| main | 3/3 | 6,9 s · 1,9 s · 1,7 s | 799 ms · 4 ms · 3 ms |
| C1.1 | 2/3 | 11,2 s · 2,1 s · 2,1 s | 5.002 ms (falhou) · 5 ms · 10 ms |

O Playwright 1.56.1 executou apenas o caso da linha 14, com um worker, sem novas tentativas automáticas, primeiro na base e depois na C1.1. O servidor de desenvolvimento reiniciou entre as versões. Os contextos foram separados. O Chromium só tinha acesso local, o adaptador usou localStorage e as configurações de conexão externa estavam vazias. O ensaio não aceitou propostas, não acionou downloads e não usou links de clientes.

Comando por árvore, após preparar esse isolamento e escolher diretórios de saída temporários distintos, fora do repositório

```sh
CI=1 node_modules/.bin/playwright test e2e/proposal-immutability.spec.ts:14 \
  --workers=1 --repeat-each=3 --retries=0 --trace=on --output="$OUTPUT"
```

## Onde a verificação perde precisão

**CONFIRMADO.** Nos seis traces, `waitForSelector("text=Proposta comercial")` resolveu pelo `span` de contexto de `PortalExperience.tsx`. A rota `portal.proposta.$token.tsx` também renderiza esse contexto durante o carregamento e na indisponibilidade. O título `h1` da proposta aparece somente com os dados. A função `settle` espera 900 ms fixos. Nem esse intervalo nem o primeiro seletor estabelecem que a versão foi carregada.

Na primeira C1.1, tempos relativos ao início da navegação para a proposta, arredondados a partir do trace

| Instante | Evento |
|---|---|
| +4.547 ms | O registro do DOM após o seletor ainda não mostra o item da v1. |
| +5.460 ms | Fim do registro da espera fixa. A chamada durou 905 ms. |
| +5.464 ms | Início de `expect(getByText(/Versão 1/)).toBeVisible()` com limite de 5 s. |
| +9.721 ms | Última conclusão observada de recurso JavaScript local. A asserção já corria. |
| +10.466 ms | A asserção falha. As asserções seguintes desse caso não executam. |
| +10.471 ms | A captura posterior contém a proposta v1. O resumo acessível de erro mostra o item da v1 e não exibe o da v2. |

A contagem dos recursos JavaScript locais concluídos após o início da asserção foi 318 na primeira C1.1 e 41 na primeira main. Nas quatro repetições seguintes, duas por árvore, foi zero. Usamos o tempo monotônico da requisição mais a duração para respostas JavaScript ou revalidações HTTP 304 após o início da navegação. São recursos do servidor local de desenvolvimento. Não são acessos ao Core. A captura posterior não determina o instante exato em que a versão se tornou visível.

**INFERIDO.** A janela intermitente é compatível com o custo de carregamento inicial e de hidratação concorrendo com a verificação. A sequência de espera começa cedo demais para servir como prova de prontidão. Os seis traces desta rodada não registraram fechamento da página antes da asserção. Houve fechamento em um trace anterior da C1, situação distinta. Naquela rodada anterior, a repetição isolada havia passado 2/3 em cada versão, inclusive na main. Não somar as duas rodadas como se fossem do mesmo código.

**NÃO VERIFICADO.** O ensaio não isola a causa do tempo inicial maior da C1.1, não exclui regressão de desempenho e não comprova imutabilidade em produção. Para uma futura correção do teste, esperar o título específico da proposta e o conteúdo carregado sob um limite justificado, dispensar a pausa fixa e manter as verificações de ausência da v2. Comparar o primeiro acesso e as repetições em condições equivalentes. Nenhum teste versionado foi alterado neste diagnóstico.
