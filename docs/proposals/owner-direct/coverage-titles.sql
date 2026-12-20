-- OD-G04 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Quantidade de contratos e partes, sem devolver documentos nem identificar pessoas.
-- Um contrato é pista para conferência manual. Nunca concede acesso ao calendário.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=5 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS ok
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','owners','owner_properties','owner_contracts','contract_parties')
  ), context AS (
    SELECT ok, (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today FROM access_check
  ), contracts AS (
    SELECT c.id,c.property_id,c.signed_at IS NOT NULL AND c.signature_status_v2::text='assinado_por_todos' AS signed,
      c.flow_status::text IN ('assinado','vigente','proximo_renovacao')
       AND ctx.today BETWEEN c.start_date::date AND coalesce(c.end_date::date,'infinity'::date) AS current_term
    FROM public.owner_contracts c CROSS JOIN context ctx
  ), active_people AS (
    SELECT id FROM public.owners WHERE is_active AND deleted_at IS NULL
  )
  SELECT ctx.today, count(*) OVER () AS expected,
    CASE WHEN p.code ~ '^IMV-[0-9]{5}$' THEN p.code
       WHEN p.property_code ~ '^IMV-[0-9]{5}$' THEN p.property_code END AS imv,
    (SELECT count(*) FROM active_people) AS people_registry,
    (SELECT count(*) FROM public.owner_properties v WHERE v.property_id=p.id AND
      v.status IN ('ativo','active') AND v.start_date::date<=ctx.today
      AND (v.end_date IS NULL OR v.end_date::date>=ctx.today)) AS current_links,
    count(DISTINCT c.id) AS contracts, count(DISTINCT c.id) FILTER (WHERE c.signed) AS signed,
    count(DISTINCT c.id) FILTER (WHERE c.signed AND c.current_term) AS valid_signed,
    count(DISTINCT a.id) FILTER (WHERE c.signed AND c.current_term AND b.include_in_contract AND
      b.role IN ('proprietario_principal','coproprietario','pj_proprietaria')) AS candidate_parties
  FROM public.properties p CROSS JOIN context ctx
  LEFT JOIN contracts c ON c.property_id=p.id
  LEFT JOIN public.contract_parties b ON b.contract_id=c.id
  LEFT JOIN active_people a ON a.id=b.owner_id
  WHERE ctx.ok AND p.status IN ('ativo','active')
  GROUP BY ctx.today,p.id,p.code,p.property_code ORDER BY imv
) x;
