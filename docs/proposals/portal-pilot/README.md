# Piloto do calendário do proprietário

**BLOQUEADO para uso real.** Esta branch não instala, corrige nem sincroniza nada. Os três preflights são as únicas consultas desta pasta para leitura no painel. O laboratório não é um script de reparo. O calendário lê o Core. A conferência da cópia do financeiro no Admin serve apenas para avaliar as consequências do vínculo incorreto.

## Evidência de 16/12/2026

**CONFIRMADO em leitura.** Painel autenticado do Lovable Cloud. Stayo Adm `696b2125-0bf9-4538-8458-05d88fc5e8a2`, Stayo App `75d7c43f-433a-4f45-80da-6ff00330bfc9`. Horários de Brasília. Conferir projeto, versão e indicador de visibilidade a cada leitura. As consultas têm instantes distintos, sem snapshot distribuído. As bases de código `9a13ecfe` no Admin e `570f738b` em joaovictorfer/stayoapp não comprovam a versão publicada.

| Hora | Consulta versionada | Evidência e limite |
| --- | --- | --- |
| 15h15 | [OC-Core-03](https://github.com/joaovictorfer/stayoapp/blob/ac6dfd2cd97596426655a771f9634be4b42e5c08/docs/proposals/owner-calendar/preflight-evidence.sql) | Visibilidade 6/6. Nenhum contrato ou parte pelas relações consultadas. Sete das oito linhas de coleta conciliadas na janela de 16/12 a 16/03, fim exclusivo. |
| 15h17 | [P1](preflight-admin.sql) em `1f6e7d73` | Primário, visibilidade integral. Um agendamento ativo a cada 15 minutos. Elegíveis 21 incluindo as duas fichas. Nenhuma ficha adicional nos alvos. A elegibilidade não prova resultado HTTP. |
| 15h18 | [S0 e S2 da #51](https://github.com/joaovictorfer/stayo-adm/blob/c32a3617c4b83b8d9a67305b39c7b11114a37e7c/docs/proposals/c1/preflight-scope13.sql) e [B da #50](https://github.com/joaovictorfer/stayo-adm/blob/9646b4f0d7e9b68597caa738756f9f2d7b8f2276/docs/proposals/audit-1a/conciliacao.sql) no Core | S0 com 28/28. Sete chaves distintas do Admin cotejadas individualmente com sete das nove do Core. As outras duas são uma reserva da A106 e um cancelamento da A206. Sem IDs de reservas no relatório. |
| 15h21 | [Cobranças da #51](https://github.com/joaovictorfer/stayo-adm/blob/c32a3617c4b83b8d9a67305b39c7b11114a37e7c/docs/proposals/c1/preflight-charges13.sql) | Duas avulsas, origem inconclusiva. Uma vencida. Uma vigente com evento de vínculo posterior à publicação. Nenhuma pendência de pagamento pela consulta. Nenhum acesso externo testado. |
| 15h23 | [P2](preflight-scope.sql) em `e5238185` | Visibilidade integral. Nenhuma referência explícita aos IDs das três fichas nos campos consultados das cobranças. Isso não recupera a origem omitida. Divergência de participante descrita abaixo. |
| 15h25 | [P3](preflight-markers.sql) em `e30b56b0` | Visibilidade integral. As sete notas são exclusivamente a versão do contrato financeiro. Cinco tarefas com valor registrado, nenhuma com horário ou instrução. Valor não prova baixa nem edição manual. |

### Escopo confirmado no Admin

| Ficha | Imóvel esperado | Vínculo lido | Reservas na ficha por entrada | Limpezas por vencimento | Despesas de novembro |
| --- | --- | --- | --- | --- | --- |
| IMP-00015 | VE-D306 | RV-A206 | 1 nov, 2 dez | 1 dez, 1 jan | 1 |
| IMP-00023 | RV-A206 | VE-D306 | 1 nov, 1 dez, 2 jan | 1 dez, 2 jan | 1 |
| IMP-00024 | RV-A106 | Sem vínculo | 0 | 0 | 0 |

As cinco limpezas estão pendentes e suas datas coincidem com a saída. Sem equipe, checklist, preparação, ajuste ou baixa identificada nas relações verificadas. As duas despesas são atribuídas ao proprietário. A origem e a competência de responsabilidade exigem conferência própria. Não movê-las junto com a reserva. Não há prova de desembolso.

As sete reservas têm `identity_pending` da identificação da **reserva**, sem relação probatória com a titularidade do imóvel. Três têm também `inconsistent` (uma na 15, duas na 23) e uma na 15 tem outro marcador. As categorias podem coincidir. Nenhum valor manual marcado. Não inferir causa, receita, pagamento ou correção financeira.

**CONFIRMADO nos relacionamentos locais.** As fichas 15 e 23 compartilham o mesmo cadastro principal. O único participante da 15 tem papel de proprietário e aponta para outro cadastro principal do piloto. Pela igualdade das duas primeiras chaves e pela terceira distinta, corresponde ao cadastro da 24. As fichas 23 e 24 não têm participantes. Há dois cadastros principais locais, ambos prospects. A correspondência interna dos dados de onboarding com o cadastro da ficha não sana a divergência. Não foram identificados titulares oficiais nas chaves do Admin, nem contas para os cadastros consultados, convites ou links de demonstrativos do piloto.

**NÃO VERIFICADO.** Propriedade ou representação legal, vigência dos contratos externos, causa da divergência e origem histórica das cobranças. Na Ayrton falta verificar um bloqueio da A106 de 27/12/2026 até a saída em 02/01/2027. A [proposta do Core](https://github.com/joaovictorfer/stayoapp/pull/32) impede usar a coleta divergente para liberar as seis noites. Não existe sincronização nova nem emissão automática de prova de disponibilidade. Ausência de reserva não equivale a noite livre.

## Ensaios em isolamento

**CONFIRMADO em PostgreSQL 17.** Usar a raiz do Admin, dependências instaladas, binários de PostgreSQL e pgcrypto. Para reproduzir também o teste cruzado, o diretório irmão admin deve conter a [#54 em 3610f8e3](https://github.com/joaovictorfer/stayo-adm/tree/3610f8e3cc30882a88313c82befa45ca1f784c10). As rotinas sobem clusters próprios em loopback com senha efêmera. Não fornecer URL de banco.

```sh
export PATH="$(pg_config --bindir):$PATH"
node tests/sql/portal-owner-key.mjs ../admin
node tests/sql/portal-pilot.mjs
```

- [owner-key.sql](owner-key.sql) é uma proposta independente, fora de migrations. Índice único parcial sobre o titular oficial não nulo. Mesma definição da #50. Coordenar antes de instalar qualquer das duas, sem repetir a criação. O preflight não encontrou grupos duplicados e o nome está livre. A proposta recusa incompatibilidade, duplicação e disputa de lock. Durante a criação, escritores de todos os cadastros de proprietário podem aguardar. Nenhum vínculo preenchido. A proposta da #54 reconheceu a chave em isolamento, com zero links e sem instalar a importação.
- [rehearsal.sql](rehearsal.sql) exige laboratório sintético, sessão e manifesto conferidos. Usa recortes das migrations do Admin e projeção mínima dos participantes. Não testa todas as funções produtivas, autenticação ou tráfego. O caso elegível simulado não representa a situação real. A conferência observada hoje exige recusa.
- No caso sintético elegível, uma transação com locks imediatos e um nulo transitório, preservando a unicidade, realinha as fichas e usa a chave oficial de cada reserva. O gatilho de limpeza acompanha as reservas. Resultado de quatro reservas e três tarefas na 15, três reservas e duas tarefas na 23. IDs mantidos. Despesas, A106 e 07 intactas. A comparação de estados impede mudanças colaterais. Auditoria única, repetição recusada. Os locks de tabela abrangem também outros imóveis durante o ensaio, sem simular contenção seletiva permanente.
- Passaram 35 recusas, incluindo participante divergente, marcadores, cobranças, histórico protegido e falha tardia de auditoria. Concorrência e reversão integral ensaiadas. A leitura concorrente não observou estado intermediário. O ensaio não autoriza usar o nulo transitório em produção. A C1 instalada poderia impedir as gravações e exige uma operação autorizada específica, sem desligar as guardas.

## Ordem de decisão

1. **BLOQUEADO.** Não há esquema C1, RPC ou guardas da #51 na leitura do Admin. Manter o portal real fechado. Priorizar a contenção seletiva das duas fichas e dois UUIDs, com autorização própria, verificação de escritores em andamento e continuidade dos demais 19 elegíveis. Não desligar o agendamento global. IMP-00007 permanece fora e A106 segue sem vínculo.
2. Conferir os contratos por imóvel, titular e vigência, revisar participante e papéis no Core e no Admin. Exigir prova independente para os documentos avulsos. Se houver exposição confirmada, restringir somente a publicação afetada em procedimento autorizado. Rever as duas despesas, as cinco tarefas e os marcadores sem apagar histórico. Repetir os preflights e interromper diante de mudança.
3. Somente com os destinos comprovados, projetar a operação real autorizada, incluindo trilha de versões, manifesto por reserva, reversão, limites de bloqueio, compatibilidade com C1 e revalidação antes de liberar escritores. Antes do commit, falha implica rollback. Após o commit, manter a proteção e exigir nova conferência para qualquer compensação. Nunca aplicar o laboratório.
4. Tratar o índice, a instalação do acesso e a retirada das retenções explícitas da #54 em decisões próprias. Confirmar o bloqueio na origem, cobertura e credenciais entre servidores. Validar carteiras completas, isolamento entre proprietários e revogação antes de liberar. Nenhuma autorização para merge, deploy, emissão de link ou alteração real é implícita.


## Complemento de 16/12/2026 · participantes

**CONFIRMADO.** O ensaio original de unicidade em `d59f2f64` utilizou a #54 em `c99a2752`. O [novo ensaio](../../../tests/sql/portal-owner-key.mjs) usa a revisão `3610f8e3`, com a projeção sintética de participantes do mesmo checkout. O índice foi reconhecido junto com as duas relações obrigatórias de participantes, sem alterar os cadastros sintéticos, gerar link ou criar sessão. O caso sem instalação da importação continua coberto.

[OC-Admin-02 e 03](https://github.com/joaovictorfer/stayo-adm/blob/3610f8e3cc30882a88313c82befa45ca1f784c10/docs/proposals/owner-calendar/README.md) confirmaram o cruzamento de cadastros entre 15, 23 e 24. A IMP-00026 tem mais de uma parte e exige conferência própria para o calendário. Isso não prova erro cadastral nem inversão de imóveis. A ficha permanece fora do ensaio corretivo. O recorte de contas, convites e relatórios não evidenciou exposição por esses caminhos.

**NÃO VERIFICADO.** O [diagnóstico de origem da A106](https://github.com/joaovictorfer/stayoapp/blob/eafd3a8d7545b4092d3ac1ff73139c64927b356a/docs/proposals/owner-calendar/preflight-block.sql) identifica a coleta de um bloqueio em 13/12, mas não comprova a vigência atual na Ayrton. Manter A106 sem vínculo. Não inferir disponibilidade pelas seis noites sem coleta diária.
