-- OD-G02 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Leituras do Guia por imóvel, sem janela futura máxima. Separar contagem histórica,
-- noites atuais/futuras e elegibilidade de consulta, sem equivaler a presença no PMS.
-- Não usar referências técnicas para autorizar acesso ou persistir a saída da consulta.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=5 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS ok
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','owners','owner_properties','reservations','pms_listing_mappings')
  ), context AS (
    SELECT ok, (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today FROM access_check
  ), links AS (
    SELECT v.property_id, count(*) AS historical, count(*) FILTER (WHERE
      v.status IN ('ativo','active') AND v.role='proprietario' AND o.is_active AND o.deleted_at IS NULL
      AND v.start_date::date<=ctx.today AND (v.end_date IS NULL OR v.end_date::date>=ctx.today)) AS current_owner
    FROM public.owner_properties v CROSS JOIN context ctx
    LEFT JOIN public.owners o ON o.id=v.owner_id GROUP BY v.property_id
  ), listings AS (
    SELECT property_id,count(*) AS mapped FROM public.pms_listing_mappings
    WHERE provider='ayrton' AND is_active AND mapping_status='mapped' GROUP BY property_id
  ), classified AS (
    SELECT r.id,r.property_id,r.is_block,r.finance_excluded,r.financial_only,r.sync_needs_review,
      r.checkin_date::date AS arrival,r.checkout_date::date AS departure,r.checkout_date::date>ctx.today AS upcoming,
      r.reservation_status::text AS state, r.cancelled_at IS NULL AND r.merged_into_reservation_id IS NULL
        AND NOT r.financial_only AND NOT r.sync_needs_review AND r.checkin_date<r.checkout_date AND (
          r.reservation_status::text='confirmed'
          OR (r.reservation_status::text='in_progress' AND r.checkin_date<=ctx.today AND r.checkout_date>=ctx.today)
          OR (r.reservation_status::text='finished' AND r.checkout_date<=ctx.today)) AS valid
    FROM public.reservations r CROSS JOIN context ctx WHERE ctx.ok
  ), totals AS (
    SELECT property_id, count(*) AS rows_in_guide, count(*) FILTER (WHERE valid AND NOT is_block) AS all_stays,
      count(*) FILTER (WHERE valid AND NOT is_block AND upcoming) AS stays,
      count(*) FILTER (WHERE valid AND is_block AND upcoming) AS blocks,
      count(*) FILTER (WHERE valid AND NOT is_block AND finance_excluded) AS all_excluded_stays,
      count(*) FILTER (WHERE valid AND upcoming AND finance_excluded AND NOT is_block) AS excluded_stays,
      count(*) FILTER (WHERE valid AND upcoming AND finance_excluded AND is_block) AS excluded_blocks,
      count(*) FILTER (WHERE upcoming AND state='cancelled') AS cancelled,
      count(*) FILTER (WHERE upcoming AND state<>'cancelled' AND NOT financial_only AND
        ((valid AND is_block IS NOT NULL) IS NOT TRUE)) AS review,
      count(*) FILTER (WHERE upcoming AND financial_only) AS financial,
      array_agg(left(encode(sha256(convert_to(id::text,'UTF8')),'hex'),24)
        || '.' || left(encode(sha256(convert_to(id::text||'|'||arrival::text||'|'||departure::text,'UTF8')),'hex'),16)
        ORDER BY id) FILTER (WHERE valid AND NOT is_block AND upcoming) AS current_refs
    FROM classified GROUP BY property_id
  )
  SELECT ctx.today, left(encode(sha256(convert_to(p.id::text,'UTF8')),'hex'),24) AS property_key,
    CASE WHEN p.code ~ '^IMV-[0-9]{5}$' THEN p.code
         WHEN p.property_code ~ '^IMV-[0-9]{5}$' THEN p.property_code END AS imv,
    CASE WHEN p.property_code ~ '^[A-Z]{2,6}-[A-Z0-9]{1,8}$' AND p.property_code NOT LIKE 'IMV-%' THEN p.property_code
         WHEN p.code ~ '^[A-Z]{2,6}-[A-Z0-9]{1,8}$' AND p.code NOT LIKE 'IMV-%' THEN p.code END AS unit_code,
    p.status IN ('ativo','active') AS active, coalesce(m.mapped,0) AS mapped,
    coalesce(l.historical,0) AS historical_links, coalesce(l.current_owner,0) AS current_owner,
    coalesce(t.rows_in_guide,0) AS rows_in_guide,coalesce(t.all_stays,0) AS all_stays,
    coalesce(t.stays,0) AS stays,coalesce(t.blocks,0) AS blocks,coalesce(t.all_excluded_stays,0) AS all_excluded_stays,
    coalesce(t.excluded_stays,0) AS excluded_stays,coalesce(t.excluded_blocks,0) AS excluded_blocks,
    coalesce(t.review,0) AS review,coalesce(t.financial,0) AS financial,coalesce(t.cancelled,0) AS cancelled,
    coalesce(t.current_refs,'{}'::text[]) AS current_refs, count(*) OVER () AS expected
  FROM public.properties p FULL JOIN totals t ON t.property_id=p.id
  CROSS JOIN context ctx LEFT JOIN links l ON l.property_id=p.id LEFT JOIN listings m ON m.property_id=p.id
  WHERE ctx.ok ORDER BY imv NULLS LAST,property_key
) x;
