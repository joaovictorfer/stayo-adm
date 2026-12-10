# Identidade da reserva — Fase 01A

Data: 10/12/2026. Implementação em branches para revisão; sem publicação, sincronização produtiva, migration ou saneamento histórico.

## Fontes e limite da evidência

- APP atual: `joaovictorfer/stayoapp`, base `22fa451d5f828934958a91c16456621ba2f899a3`.
- ADM: `joaovictorfer/stayo-adm`, base `7cff86727ff02779256a4103d865b62348c6f0c3`.
- O APP/Core permanece a fonte operacional. O ADM continua consumindo as APIs existentes.
- Código e testes locais foram examinados diretamente. A auditoria de 546 reservas e o estado publicado foram relatados por Victor a partir da inspeção do Lovable Cloud; não foram repetidos nesta implementação.
- O repositório antigo `STAYO.APP` não foi editado.

## Problema e contrato

O statement anterior escolhia nome e documento separadamente: nome da reserva podia acompanhar documento do hóspede principal. O importador também podia substituir só o documento ou só o nome, mantendo o outro campo antigo.

O APP passa a escolher uma única fonte para o conjunto. Qualquer nome ou documento na reserva faz a reserva prevalecer, mesmo parcial. Só quando ambos estiverem ausentes o principal único pode fornecer o conjunto. Sem principal único, a identidade permanece ausente/ambígua. Nomes iguais não comprovam vínculo.

O contrato acrescenta `titular_guest.identity`:

```json
{
  "version": 1,
  "source": "reservation | primary_guest | none",
  "source_id": "UUID da fonte ou null"
}
```

`status=resolved` indica fonte única selecionada, não completude nem validação civil. CPF com checksum válido também não prova titularidade. O ADM exige contexto de reserva e imóvel, versão 1, origem declarada, `document_visibility=sensitive_scope`, nome preenchido e CPF válido ou documento estrangeiro completo. A origem `primary_guest` é atestada pelo APP; o ADM não infere pessoas por nome nem por coincidência parcial de dados.

## Persistência e preservação

- Conjunto completo: um único update escreve `guest_name`, `guest_cpf` e `guest_document`. Ao mudar o tipo de documento, limpa a coluna incompatível.
- Resposta parcial, legada, restrita, inválida ou indisponível: não sobrescreve nenhum dos três campos salvos, inclusive em `fresh=true`. Uma nova linha mantém o nome da lista e documentos nulos, com pendência explícita.
- `identity_pending` usa o array existente `missing_amounts`; nenhuma migration é necessária. A composição ocorre depois das decisões financeiras e manuais. Resolver identidade remove somente esse marcador.
- Rotinas concluídas/recebimentos diretos protegidos podem receber identidade completa ou marcador, sem alterar seus valores. Falhas de gravação são reportadas.
- Competências com repasse registrado permanecem intocadas, inclusive reservas que apareçam movidas para outro mês.
- A API financeira, suas fórmulas, valores e critérios de exclusão não são alterados. Ajustes manuais continuam preservados.

## Efeito visível e financeiro

Tela mensal/anual e PDFs mostram “Identidade pendente” no lugar do documento retido. Os PDFs parciais podem continuar sendo gerados conforme a regra atual, sem imprimir CPF/documento pendente como identificação confirmada.

**A pendência impede fechamento definitivo e preparação/registro de Pix pelos gates já existentes.** `computeStatement`, `assertPayoutPaymentReady` e a RPC de repasse já tratam `missing_amounts` não vazio como pendência. Nenhuma regra foi afrouxada; os totais monetários permanecem iguais, mas a elegibilidade do fechamento é afetada. O teste de readiness comprova ambos os efeitos.

Publicar as duas partes não resolve automaticamente casos de nome na reserva e documento somente no principal. Eles continuam parciais pela prioridade deliberada à reserva. A promoção segura de identidade do Web Check-in e a revisão histórica exigem outra fase, com critérios de vínculo, auditoria e autorização próprios.

## Portal: mitigação e limite aberto

Novos snapshots sinalizados incluem `identityPending=true`, omitem CPF mascarado e não oferecem consulta de CPF na interface. O campo é opcional para manter compatibilidade com snapshots anteriores.

Essa mitigação **não altera snapshots já publicados nem bloqueia a chamada direta da RPC `owner_workspace_guest_document`**. A migration 0098 mantém consulta ao CPF atual após checagem de vínculo/papel/reserva publicada, sem filtro de identidade pendente. Um snapshot histórico pode ter nome antigo enquanto a RPC consulta documento atualizado. Esta fronteira precisa de fase específica; não considerar a Fase 01A como fechamento integral do portal.

## Ordem de implantação futura

1. Revisar as duas PRs e o impacto das pendências sobre os fechamentos. Nenhum merge/deploy está incluído nesta entrega.
2. Publicar primeiro o consumidor ADM com o tratamento seguro de legado; depois o contrato APP. O ADM antigo ainda faria atualização parcial de documento e não deve permanecer como consumidor após a troca do provider.
3. Durante a janela com provider legado, o ADM preservará identidade salva e marcará pendência. Os jobs existentes podem executar automaticamente após a publicação: planejar essa janela e os fechamentos antes de implantar.
4. Conferir uma amostra autorizada no ambiente correto, cobrindo CPF, estrangeiro, resposta parcial/restrita, registros protegidos e o corte pago. Não usar essa validação para corrigir toda a base.
5. Em rollback, manter o consumidor seguro: ele aceita a volta do provider legado preservando o conjunto e sinalizando pendência. Reverter apenas o consumidor ao comportamento antigo reabre a mistura. Não executar rollback ou apagar marcadores sem decisão explícita.

## Validação e próximos recortes

Os testes usam dados sintéticos e banco/HTTP simulados. Cobrem coerência da origem, escopos, contexto, falhas, fresh, idempotência, documentos estrangeiros, preservação de valores/ajustes, registros protegidos e competência paga. Testes dos renderizadores mensal/anual capturam os textos enviados a `drawText`; não são validação visual de navegador ou produção.

O typecheck do ADM no HEAD base foi aprovado. O APP tem `package-lock.json` já divergente do `package.json`; o ADM versiona `bun.lock`. A validação local usou instalação npm sem editar manifest/lock. Essa execução não prova instalação reprodutível pelos locks existentes. Resultados finais, comandos e ressalvas de lint ficam na PR.

Continuam fora desta fase: reconciliação e backfill de identidades, exclusividade transacional do principal, limpeza explícita de CPF/cadastro central, eventos incrementais de identidade, fechamento da RPC do portal, revisão de permissões do endpoint financeiro e remoção dos relatórios do APP. A retirada dos relatórios deve preservar APIs, modelos e tabelas compartilhadas.
