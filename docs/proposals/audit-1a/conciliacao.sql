-- DOIS PROJETOS. Executar cada SELECT separadamente e só no seu destino.
-- Identificadores pseudonimizados continuam restritos. Não publicar as saídas por linha.
-- Primeira leitura com [] de cada lado. Na segunda, preencher [] só com a lista dos
-- hashes ausentes no outro conjunto. Entradas nunca entram no GitHub. Não usar tokens.
-- Confrontar por reservation_key (não por mês). Exigir a mesma cardinalidade de cada leitura integral.
-- Interromper se houver truncamento, mudança do conjunto ou visão restrita.

-- A. SOMENTE ADMIN. Pesquisa também casos fora das três fichas pelo hash recebido de B.
WITH search AS (
  SELECT DISTINCT k FROM jsonb_array_elements_text('[]'::jsonb) AS a(k) WHERE k ~ '^[0-9a-f]{64}$'
), rows_local AS (
  SELECT p.code,p.core_property_id,r.id,r.implementation_id,
         encode(sha256(convert_to(r.central_reservation_id::text,'UTF8')),'hex') AS reservation_key,
         to_char(r.checkin_date,'YYYY-MM') AS checkin_month,
         to_char(r.checkout_date,'YYYY-MM') AS checkout_month,cardinality(r.manual_amounts)>0 AS manual
  FROM public.payout_reservations r LEFT JOIN public.implementation_projects p ON p.id=r.implementation_id
  WHERE r.central_reservation_id IS NOT NULL
)
SELECT count(*) OVER () AS rows_in_scope,r.reservation_key,r.code,r.implementation_id,
       r.core_property_id,r.checkin_month,r.checkout_month,r.manual,
       EXISTS (SELECT 1 FROM public.payout_reservation_adjustments a WHERE a.reservation_id=r.id) AS adjusted,
       EXISTS (SELECT 1 FROM public.payout_transfers t
          WHERE t.implementation_id=r.implementation_id AND t.competence=r.checkin_month) AS transfer_recorded,
       EXISTS (SELECT 1 FROM public.op_tasks t WHERE t.payout_reservation_id=r.id) AS has_task,
       EXISTS (SELECT 1 FROM public.op_reservation_preparation x WHERE x.reservation_id=r.id) AS prepared
FROM rows_local r
WHERE r.code IN ('IMP-00024','IMP-00023','IMP-00015')
   OR r.reservation_key IN (SELECT k FROM search)
ORDER BY r.reservation_key,r.implementation_id;

-- B. SOMENTE CORE. Inclui linhas excluídas da API e eventuais imóveis de fora identificados por A.
WITH search AS (
  SELECT DISTINCT k FROM jsonb_array_elements_text('[]'::jsonb) AS a(k) WHERE k ~ '^[0-9a-f]{64}$'
), official AS (
  SELECT encode(sha256(convert_to(r.id::text,'UTF8')),'hex') AS reservation_key,r.property_id,
         to_char(r.checkin_date,'YYYY-MM') AS checkin_month,
         to_char(r.checkout_date,'YYYY-MM') AS checkout_month,
         r.is_block,r.finance_excluded,r.financial_only,
         r.reservation_status='cancelled' AS cancelled,r.cancelled_at IS NOT NULL AS has_cancel_date,
         r.merged_into_reservation_id IS NOT NULL AS merged
  FROM public.reservations r
)
SELECT count(*) OVER () AS rows_in_scope,o.*
FROM official o
WHERE o.property_id IN ('179ea1e1-2512-497b-9d3e-05c4c4c15cd8','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a',
                        '828b38a7-9250-48f5-9633-6f11b4183015')
   OR o.reservation_key IN (SELECT k FROM search)
ORDER BY o.reservation_key;

-- C. SOMENTE ADMIN. Referências publicadas, inclusive expiradas, revogadas, sem mês válido
-- ou sem reserva visível. Cruzar a chave pseudonimizada com B. A origem atual pode ter mudado.
WITH refs AS (
  SELECT p.code,l.id AS link_id,
         CASE WHEN l.revoked_at IS NOT NULL THEN 'revogado' WHEN l.expires_at<=now() THEN 'expirado'
              WHEN l.owner_id IS DISTINCT FROM p.owner_id THEN 'outro_titular' ELSE 'vigente' END AS state,
         CASE WHEN m.item->>'competence' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
              THEN m.item->>'competence' END AS period,
         CASE WHEN b.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (b.item->>'id')::uuid END AS local_id,
         b.item IS NOT NULL AS has_item
  FROM public.implementation_projects p JOIN public.owner_workspace_links l ON l.implementation_id=p.id
  LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.snapshot->'months')='array'
      THEN l.snapshot->'months' ELSE '[]'::jsonb END) m(item) ON true
  LEFT JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.item->'reservations')='array'
      THEN m.item->'reservations' ELSE '[]'::jsonb END) b(item) ON true
  WHERE p.code IN ('IMP-00024','IMP-00023','IMP-00015')
)
SELECT f.code,f.state,f.period,encode(sha256(convert_to(r.central_reservation_id::text,'UTF8')),'hex') AS reservation_key,
       count(DISTINCT f.link_id) AS versions,count(*) FILTER (WHERE f.has_item) AS reservation_items,
       count(*) FILTER (WHERE f.has_item AND r.id IS NULL) AS missing_or_invalid,
       count(*) FILTER (WHERE r.id IS NOT NULL AND f.period IS DISTINCT FROM to_char(r.checkin_date,'YYYY-MM')) AS month_changed
FROM refs f LEFT JOIN public.payout_reservations r ON r.id=f.local_id
GROUP BY 1,2,3,4 ORDER BY 1,2,3,4;
