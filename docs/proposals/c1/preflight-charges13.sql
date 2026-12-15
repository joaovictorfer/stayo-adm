-- C1.3 · somente leitura · Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Conferir identidade antes. Uma linha com visible=false ou erro impede interpretação.
-- Um grupo representa cobranças distintas. Nunca agrupar por nome, texto livre ou dono.
WITH visibility AS (
  SELECT statement_timestamp() AS checked_at,
    bool_and(has_table_privilege(rel,'SELECT') AND NOT row_security_active(rel)) AS visible
  FROM unnest(ARRAY['public.implementation_projects'::regclass,
    'public.stayo_charges'::regclass,'public.stayo_charge_payments'::regclass]) AS r(rel)
), pilot AS (
  SELECT id::text AS project,code FROM public.implementation_projects
  WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
), evaluated AS (
  SELECT
    CASE WHEN c.implementation_id IS NULL THEN 'avulsa'
         WHEN p.code IS NOT NULL THEN p.code
         WHEN i.id IS NULL THEN 'referência ausente' ELSE 'outra ficha' END AS current_scope,
    h.pilot_history, h.link_events>0 AS reassignment_recorded,
    h.link_after_publish, h.unparsed_link,
    CASE WHEN c.snapshot IS NULL THEN 'sem documento'
         WHEN c.snapshot->>'id' IS DISTINCT FROM c.id::text THEN 'ID da cobrança ausente ou divergente'
         WHEN c.snapshot->>'implementationId' IS NULL THEN 'origem inconclusiva'
         WHEN p_doc.code IS NOT NULL THEN p_doc.code ELSE 'referência fora do piloto ou inválida' END
      AS document_reference,
    CASE WHEN c.state='draft' THEN 'rascunho' WHEN c.state='cancelled' THEN 'cancelada'
         WHEN c.revoked_at IS NOT NULL THEN 'revogada'
         WHEN c.state IS DISTINCT FROM 'open' OR c.expires_at IS NULL OR c.token_hash IS NULL
           OR length(c.token_hash)<>64 THEN 'sem vigência comprovada'
         WHEN c.expires_at<=v.checked_at THEN 'vencida' ELSE 'vigente' END AS validity,
    c.snapshot IS NOT NULL AS has_document,
    EXISTS (SELECT FROM public.stayo_charge_payments t WHERE t.charge_id=c.id
      AND t.status='pending') AS has_pending
  FROM public.stayo_charges c CROSS JOIN visibility v
  LEFT JOIN public.implementation_projects i ON i.id=c.implementation_id
  LEFT JOIN pilot p ON p.project=c.implementation_id::text
  LEFT JOIN pilot p_doc ON p_doc.project=c.snapshot->>'implementationId'
  CROSS JOIN LATERAL (
    WITH events AS (
      SELECT n, item LIKE 'Vínculo administrativo:%' AS is_link,
        substring(item FROM '^Vínculo administrativo: (avulsa|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) · ') AS destination,
        min(n) FILTER (WHERE item LIKE 'Demonstrativo publicado · %') OVER () AS published_at_index
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.history)='array'
        THEN c.history ELSE '[]'::jsonb END) WITH ORDINALITY AS e(item,n)
    )
    SELECT coalesce(array_agg(DISTINCT h.code ORDER BY h.code)
        FILTER (WHERE h.code IS NOT NULL),ARRAY[]::text[]) AS pilot_history,
      count(*) FILTER (WHERE is_link) AS link_events,
      coalesce(bool_or(is_link AND n>published_at_index),false) AS link_after_publish,
      jsonb_typeof(c.history) IS DISTINCT FROM 'array'
        OR coalesce(bool_or(is_link AND destination IS NULL),false) AS unparsed_link
    FROM events LEFT JOIN pilot h ON h.project=destination
  ) h
  WHERE v.visible
), grouped AS (
  SELECT current_scope,pilot_history,reassignment_recorded,link_after_publish,
    unparsed_link,document_reference,validity,
    count(*) AS charges,count(*) FILTER (WHERE validity='vigente' AND has_document) AS potentially_readable,
    count(*) FILTER (WHERE has_pending) AS charges_with_pending_payment
  FROM evaluated GROUP BY 1,2,3,4,5,6,7
)
SELECT v.checked_at,v.visible,
  CASE WHEN v.visible THEN (SELECT count(*) FROM evaluated) END AS total_charges,
  g.* FROM visibility v LEFT JOIN grouped g ON true
ORDER BY current_scope,pilot_history,document_reference,validity,reassignment_recorded,link_after_publish,unparsed_link;
