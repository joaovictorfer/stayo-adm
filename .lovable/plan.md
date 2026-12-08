# Corrigir a busca de reservas e esclarecer as pendências de repasse

## O que a análise confirmou

- **Demora real:** quatro chamadas administrativas no site publicado levaram entre **153 e 158 segundos**; duas execuções automáticas levaram **169 e 181 segundos**. Os registros não identificam o nome da função administrativa, portanto não atribuo essas quatro chamadas ao anual sem ressalva.
- **Busca em sequência:** o anual percorre os 12 meses; dentro de cada mês, consulta cada reserva separadamente. Para cada reserva são feitas duas consultas ao STAYO APP, depois uma gravação local. A espera se acumula.
- **A integração v1.2 já responde:** uma consulta real, somente de leitura, retornou HTTP 200 em **6,15 segundos**; o demonstrativo antigo respondeu em **1,34 segundo**. A amostra financeira estava completa, mas declarou pagamento direto **não aplicável**. Uma reserva não certifica todo o ano.
- **B103:** existem **32 reservas de 2026**, todas com marcador de leitura v1.2, mas todas permanecem com repasse pela STAYO. A configuração de pagamento do imóvel está vazia, e a importação preserva o fluxo antigo. Atualizar reservas não corrige isso sozinho.
- **14 reservas têm campos pendentes:** nove com recebimento direto ausente e sem comprovação, quatro sem taxa da plataforma e uma sem valor da reserva. Essas pendências são diferentes de falha de conexão e não podem ser apagadas para “fechar” o relatório.
- **Falhas escondidas:** erros de gravação não são apresentados individualmente; falhas de consultas podem preservar dados antigos sem informar quantas reservas falharam. A lista também pode terminar no limite de 20 páginas sem acusar que foi truncada.
- **Falhas do serviço publicado:** as execuções automáticas das **17h e 17h30 de Brasília** receberam 503 por recusa de inicialização do serviço. Isso é separado das pendências financeiras e não prova falta de capacidade do banco.
- **Banco:** as duas consultas de atualização de reservas mais frequentes têm tempo médio de execução de aproximadamente **1–1,65 ms**. Não há evidência suficiente para recomendar aumento da instância.
- Há poucos dados de visitas para classificar a velocidade geral da página: LCP p75 de **8,9 s em seis leituras**, FCP p75 de **3,8 s em seis leituras** e INP p75 de **96 ms em oito leituras**. Não são amostras suficientes para um diagnóstico geral de desempenho.

## Correção proposta

**Regra:** atualizar reservas deve terminar com um resultado claro, preservar informações válidas e nunca tratar falha de consulta como ausência de valor ou pagamento concluído.

### Locais conferidos no código

| Local | Resultado da conferência |
|---|---|
| Repasses mensal e anual | Usam a mesma importação sequencial; não mostram progresso por mês nem todas as falhas individuais. |
| Importar proprietários, no relatório | Usa a mesma paginação limitada; algumas falhas de gravação também não são verificadas. Não alterar vínculos ou configurações nesta correção. |
| Resumo operacional e Painel de imóveis | Usam o botão compartilhado de busca; erros na atualização automática são ocultados. |
| Calendário operacional e Agenda | Mesmo botão compartilhado; a atualização não invalida a consulta `op-calendar` usada pelo calendário. |
| Limpeza | Mesmo botão; mostra falha na ação manual, mas omite falhas na busca silenciosa. |
| Atualização automática de 15 minutos | Executa todos os imóveis em sequência e retorna `ok: true` mesmo quando parte dos imóveis falha. As recusas de inicialização constatadas ocorreram neste caminho. |
| Criação automática de rotina no banco | `op_reservation_routine_sync` evita duplicação, não cria limpeza retroativa e altera apenas rotinas pendentes, preservando o dia escolhido manualmente. Segue essas regras e não precisa de mudança. |

Os locais acima foram lidos; não executei importações para testar, pois isso modificaria registros reais. A correção compartilhada deve alcançar os caminhos afetados, preservando serviços concluídos, pagamentos realizados e fechamentos existentes.

### 1. Busca anual com andamento e resultado por mês
- Dividir o ano em chamadas menores, com indicação do mês em processamento e dos meses concluídos.
- Permitir repetir apenas meses que falharam, sem refazer todo o ano.
- Processar um número limitado de reservas simultaneamente, respeitando o limite de conexões do serviço.
- Manter relatórios existentes disponíveis durante a atualização.

### 2. Preservação de dados e falhas explícitas
- Informar separadamente reservas novas, atualizadas, preservadas por falha, ajustes manuais e erros de gravação.
- Não substituir valores conhecidos por zero quando uma resposta não informar o campo.
- Não apagar registros com base em uma lista incompleta: paginação inválida, repetida ou truncada deve interromper a reconciliação desse mês.
- Diferenciar “falha ao consultar” de “valor ausente”, “pagamento sem comprovação” e “configuração de repasse divergente”.
- Atualizar também a consulta do Calendário após a busca e apresentar resultado parcial na busca silenciosa e na recorrência, sem anunciar sucesso integral quando houve falha.
- Não modificar registros já pagos, concluídos ou fechados nem suas rotinas associadas; mudanças históricas permanecem fora desta etapa.

### 3. B103: conciliar configuração, sem mudança histórica automática
- Mostrar a divergência entre a informação fornecida por você — Airbnb dividindo pagamentos diretamente —, o fluxo local antigo e a resposta atual do STAYO APP.
- Conferir a configuração e as respostas das reservas afetadas antes de propor uma correção por registro.
- Não transformar a parte do proprietário em dívida STAYO nem apresentar participação calculada como pagamento comprovado.
- Manter o informe parcial e os pagamentos bloqueados enquanto os valores ou a modalidade estiverem pendentes.

### 4. Conferência e entrega
- Testar em ambiente isolado: importação repetida, falha em um mês, resposta incompleta, erro de gravação, preservação de ajuste manual, paginação truncada e limite de simultaneidade.
- Conferir computador e celular: andamento, resultado parcial, nova tentativa e atualização da listagem.
- Entregar uma lista por reserva do que foi consultado, do que continua pendente e do que depende de correção no STAYO APP.

## Limites

Esta análise não importou reservas, não alterou históricos, não realizou pagamentos e não publicou mudanças. A correção proposta também não autoriza mudanças históricas automáticas no B103. A falha de inicialização do serviço publicado será acompanhada separadamente; não será mascarada com alterações nos valores financeiros.

## Detalhes técnicos

- Reutilizar `syncCentralReservations` por competência na interface anual, com progresso e retomada; conservar o contrato existente para outros consumidores.
- Extrair o processamento compartilhado de reservas para um auxiliar server-side com concorrência limitada, usando o mesmo caminho mensal/automático.
- Usar resultados tipados e erros seguros por categoria, sem dados pessoais, respostas financeiras completas ou credenciais em logs.
- Manter cálculos de saldo e validação de pagamento existentes; estes ajustes tratam transporte, integridade da importação e comunicação das pendências.