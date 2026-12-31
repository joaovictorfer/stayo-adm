-- P3 · Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2 · só contagens, sem conteúdo de notas ou valores.
-- Distingue marcadores técnicos de outras anotações. As categorias podem se sobrepor.
-- "com_valor" não distingue a origem do valor nem comprova liquidação.
SELECT v.instante, v.integral, dados.*
FROM (
  SELECT statement_timestamp() AS instante, NOT pg_is_in_recovery() AND count(*)=3
    AND bool_and((c.relkind IN ('r','p') AND has_schema_privilege(c.relnamespace,'USAGE')
    AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) IS TRUE) AS integral
  FROM unnest(ARRAY['public.implementation_projects','public.payout_reservations','public.op_tasks']) alvo(rel)
  LEFT JOIN pg_class c ON c.oid=to_regclass(alvo.rel)
) v LEFT JOIN LATERAL (
 SELECT p.code AS ficha, r.*, t.*
 FROM public.implementation_projects p
 CROSS JOIN LATERAL (
   SELECT count(*) AS reservas,
     count(*) FILTER (WHERE notes='[finance-contract:finance-v1.2.0-2026-12-08]') AS so_versao,
     count(*) FILTER (WHERE notes IS NOT NULL AND notes<>'[finance-contract:finance-v1.2.0-2026-12-08]') AS outras_notas,
     count(*) FILTER (WHERE 'inconsistent'=ANY(missing_amounts)) AS inconsistencias,
     count(*) FILTER (WHERE 'receivable_unavailable'=ANY(missing_amounts)) AS consulta_indisponivel,
     count(*) FILTER (WHERE 'identity_pending'=ANY(missing_amounts)) AS identidade_pendente_reserva,
     count(*) FILTER (WHERE EXISTS (SELECT FROM unnest(missing_amounts) x(k)
       WHERE k IS NULL OR k NOT IN ('inconsistent','receivable_unavailable','identity_pending'))) AS demais_marcadores
   FROM public.payout_reservations WHERE implementation_id=p.id
 ) r
 CROSS JOIN LATERAL (
   SELECT count(*) AS tarefas,count(*) FILTER (WHERE amount IS NOT NULL) AS com_valor,
     count(*) FILTER (WHERE scheduled_time IS NOT NULL) AS com_horario,
     count(*) FILTER (WHERE guidance IS NOT NULL) AS com_instrucao
   FROM public.op_tasks WHERE implementation_id=p.id
 ) t
 WHERE v.integral AND p.code IN ('IMP-00015','IMP-00023','IMP-00024')
) dados ON true ORDER BY ficha;
