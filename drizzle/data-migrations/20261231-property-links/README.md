# Conciliação das fichas D306, A206 e A106

Este lote manual de dados fica fora do journal do Drizzle. Abrir ou integrar a PR não executa a migração. O projeto de destino é o Stayo Adm `696b2125-0bf9-4538-8458-05d88fc5e8a2`. O Guia permanece em modo de leitura. A execução em produção depende de autorização específica.

## Conferência

1. Conferir a revisão GitHub, as proteções do portal e a identidade dos dois projetos. Conferir as permissões, RLS, os dois índices únicos (imóvel no Core e reserva na Central) e os gatilhos de proteção de competência e de rotina. A versão do banco observada corresponde à 0115. Uma versão diferente exige nova análise.
2. Em janela sem gravações concorrentes nestas fichas, inclusive de rascunhos no Storage, executar apenas o SELECT de `01-core-readonly.sql` no Stayo App `75d7c43f-433a-4f45-80da-6ff00330bfc9`. Conferir 8 registros brutos, 8 elegíveis, 8 UUIDs, 8 códigos distintos e a distribuição 4/2/2. O resumo deve ser idêntico a `expected` no segundo arquivo. Qualquer diferença interrompe o lote.
3. Conferir no ADM a consulta `03-adm-readonly.sql` e os vínculos locais. Antes da correção, a consulta agrupa por **destino esperado**. São 4, 2 e 2 divergências, zero auditorias e somente a IMP-00024 com vínculo correto. Não deve haver repasses, ajustes, documento mensal, novos acessos, execução das limpezas ou divergência de titulares em relação à revisão. O registro adicional da IMP-00015 continua sob análise e deve ser preservado. A contenção do portal deve permanecer ativa.
4. Quando autorizado, aplicar no ADM somente o conteúdo integral de `02-adm-reconcile.sql` da revisão aprovada. O comando verifica lote, histórico, acessos, titulares e rotinas, mantém cada ID local e usa o gatilho existente. Se houver erro, a transação é desfeita. Não remover travas, reprocessar o journal ou fazer uma troca parcial.
5. Repetir os dois SELECTs imediatamente. No ADM, as três linhas devem ter vínculo correto, uma auditoria e zero divergências cada. Confirmar que titulares, condições, despesas, valores, RLS e permissões permanecem inalterados. Se aparecer uma diferença após a confirmação, manter o fechamento em revisão e preparar uma correção incremental a partir das auditorias. Não inverter o lote automaticamente.
6. Só depois da conciliação usar a atualização normal de dezembro do D306 para importar a RSV-00597 e conferir as duas reservas do mês. As reservas de novembro e janeiro seguem a competência da entrada. A RSV-00531, cancelada no A206, fica fora do lote. Conferir os recebimentos antes do fechamento.

| Destino | Reservas já existentes | Limpezas pendentes |
| --- | --- | --- |
| IMP-00015 · Vêneto D306 | RSV-00494, RSV-00546, RSV-00537, RSV-00555 | 3 |
| IMP-00023 · Ravena A206 | RSV-00498, RSV-00575 | 1 |
| IMP-00024 · Ravena A106 | RSV-00545, RSV-00551 | 2 |

A transação não muda reservas no Guia, contratos, propostas, contas, proprietários, acessos ou documentos publicados. O fluxo do ADM rejeita novas tentativas de vincular unidades incompatíveis. Uma mudança legítima de unidade na origem continua exigindo conciliação antes de redistribuir o histórico.
