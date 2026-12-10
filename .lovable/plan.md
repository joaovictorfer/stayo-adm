# Habilitar VE-D306, RV-A303, RV-A206 e RV-A106 para o repasse de novembro

## O que encontrei
O relatório de repasse mostra só imóveis com situação **Ativo** e vinculados a um imóvel do STAYO APP.

| Imóvel | Situação | Vínculo STAYO APP | Reservas no Admin |
|---|---|---|---|
| Ravena A303 (IMP-00014) | Prospecto (classificado "em operação") | Sim | 4 (1 em novembro) |
| Ravena A206 (IMP-00023) | Em implantação | Não | 0 |
| Ravena RV-A106 (IMP-00024) | Em implantação | Não | 0 |
| VE-D306 | Não encontrado com esse nome; o mais próximo é "Vêneto Treviso 306" (IMP-00015), em implantação e sem vínculo | Não | 0 |

Saúde das reservas:
- **A303**: a reserva de novembro (Manu Perini, RSV-00479, 19 a 22/11) está completa: valores, CPF e sem pendências. Ela aparece como "recebida pela STAYO", não como pagamento direto do Airbnb. As 3 reservas de dez/jan estão com a identidade do titular pendente de confirmação.
- **A206, A106 e D306**: sem nenhuma reserva, porque ainda não estão vinculados ao STAYO APP. A sincronização só puxa reservas de imóveis vinculados.
- O Zagonel 306 e o Vêneto G303 apareceram na busca, mas não são os imóveis pedidos.

## Passos
1. Confirmar qual cadastro é o VE-D306.
2. Para A206, A106 e D306: localizar o imóvel correspondente no STAYO APP (só leitura) e gravar o vínculo pela rotina de vínculo existente, que já confere o imóvel no App antes de salvar.
3. Mudar a situação dos quatro para **Ativo** e a classificação para "em operação". O banco recusa Ativo sem vínculo, então este passo vem depois do 2.
4. Rodar "Atualizar reservas" em novembro/2026 para os quatro, e não "Limpar e reimportar".
5. Revisar as reservas trazidas: valores, taxa, limpeza, CPF/documento, quem recebeu (STAYO ou Airbnb direto) e sobreposição de datas. Depois, relatar o que ficou pendente.

## Detalhes técnicos
- Elegibilidade: `isPayoutPropertyEligible` exige `status = 'ativo'` e `core_property_id`. O trigger `implementation_require_app_link_for_active` reforça a regra.
- Vínculo via `property-link.functions.ts` (relê o imóvel na API Central; índice único parcial).
- Não mexe em código, cálculos nem repasses pagos.
