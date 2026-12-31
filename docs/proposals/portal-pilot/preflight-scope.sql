-- P2 · Somente leitura · Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Complementa P1. Comparações locais não autorizam titularidade. Não devolve chaves nem texto livre.
-- A busca por referência explícita não encontra um vínculo anterior que nunca foi gravado.
SELECT a.instante, a.integral, dados.*
FROM (
  SELECT statement_timestamp() AS instante, NOT pg_is_in_recovery() AND count(*)=5
    AND bool_and((c.relkind IN ('r','p') AND has_schema_privilege(c.relnamespace,'USAGE')
    AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) IS TRUE) AS integral
  FROM unnest(ARRAY['public.implementation_projects','public.implementation_owners',
    'public.payout_reservations','public.op_tasks','public.stayo_charges']) alvo(rel)
  LEFT JOIN pg_class c ON c.oid=to_regclass(alvo.rel)
) a LEFT JOIN LATERAL (
  WITH piloto AS (
    SELECT id,code,owner_id FROM public.implementation_projects
    WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
  )
  SELECT p.code AS ficha,p.owner_id IS NOT NULL AS cadastro,
    (SELECT count(*) FROM piloto x WHERE x.id<>p.id AND x.owner_id=p.owner_id) AS mesmo_cadastro_piloto,
    (SELECT count(*) FROM public.implementation_projects x WHERE x.owner_id=p.owner_id
      AND NOT EXISTS (SELECT FROM piloto k WHERE k.id=x.id)) AS mesmo_cadastro_fora,
    partes.*, reservas.*, tarefas.*,
    (SELECT count(*) FROM public.stayo_charges c WHERE c.implementation_id=p.id
      OR strpos(lower(c.snapshot::text),p.id::text)>0 OR strpos(lower(c.draft::text),p.id::text)>0
      OR strpos(lower(c.history::text),p.id::text)>0) AS cobrancas_com_id
  FROM piloto p
  CROSS JOIN LATERAL (
    SELECT count(*) AS participantes,
      count(*) FILTER (WHERE role='proprietario') AS principais,
      count(*) FILTER (WHERE owner_id IS DISTINCT FROM p.owner_id) AS outros_cadastros,
      count(*) FILTER (WHERE owner_id IS DISTINCT FROM p.owner_id AND EXISTS (
        SELECT FROM piloto k WHERE k.id<>p.id AND k.owner_id=o.owner_id)) AS de_outra_ficha_piloto
    FROM public.implementation_owners o WHERE o.implementation_id=p.id
  ) partes
  CROSS JOIN LATERAL (
    SELECT count(*) AS reservas,
      count(*) FILTER (WHERE cardinality(manual_amounts) IS DISTINCT FROM 0) AS manuais,
      count(*) FILTER (WHERE cardinality(missing_amounts) IS DISTINCT FROM 0) AS incompletas,
      count(*) FILTER (WHERE notes IS NOT NULL) AS com_notas,
      count(*) FILTER (WHERE payout_flow IS DISTINCT FROM 'stayo' OR owner_direct_cents IS DISTINCT FROM 0) AS fluxo_especial
    FROM public.payout_reservations WHERE implementation_id=p.id
  ) reservas
  CROSS JOIN LATERAL (
    SELECT count(*) AS tarefas,count(*) FILTER (WHERE t.scheduled_time IS NOT NULL OR t.guidance IS NOT NULL
      OR t.amount IS NOT NULL) AS detalhes_manuais_ou_valor,
      count(*) FILTER (WHERE t.implementation_id IS DISTINCT FROM r.implementation_id
        OR t.due_date IS DISTINCT FROM r.checkout_date) AS vinculo_ou_data_diverge
    FROM public.op_tasks t LEFT JOIN public.payout_reservations r ON r.id=t.payout_reservation_id
    WHERE t.implementation_id=p.id OR r.implementation_id=p.id
  ) tarefas
  WHERE a.integral
) dados ON true ORDER BY ficha;
