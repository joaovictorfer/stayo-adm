-- OD-G05 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Mesmo dia e universo ativo de OD-G02/03. Só leitura de correspondências já persistidas.
-- Números por via podem se sobrepor. Datas e tipo validam a chave, nunca a substituem.
-- Coincidência de períodos é um alerta. Não atribui identidade nem prova duplicação.
-- pms_apply_items é histórico de revisão. stays_fresh_sync_blocks é coleta legada do Stays,
-- sem chave de bloco Ayrton. Nenhuma das duas tabelas equivale a uma reserva operacional.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=7 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_schema_privilege(c.relnamespace,'USAGE') AND has_table_privilege(c.oid,'SELECT')
      AND NOT row_security_active(c.oid)) AS ok,
      (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','reservations','pms_listing_mappings','pms_reservation_mappings',
       'pms_reservation_staging','pms_apply_items','stays_fresh_sync_blocks')
  ), listings AS (
    SELECT external_listing_id,property_id,count(*) OVER (PARTITION BY external_listing_id) AS n
    FROM public.pms_listing_mappings
    WHERE provider='ayrton' AND is_active AND mapping_status='mapped' AND nullif(btrim(external_listing_id),'') IS NOT NULL
  ), stage AS (
    SELECT s.id AS sid,s.matched_reservation_id AS linked,s.external_listing_id AS listing,
      nullif(s.external_reservation_id,'') AS ref,s.check_in,s.check_out,s.record_kind='block' AS block,
      p.id AS unit,count(*) OVER (PARTITION BY s.external_reservation_id,
        CASE WHEN s.record_kind='block' THEN s.external_listing_id END,s.record_kind) AS copies
    FROM public.pms_reservation_staging s CROSS JOIN access_check ctx
    LEFT JOIN listings m ON m.external_listing_id=s.external_listing_id AND m.n=1
    LEFT JOIN public.properties p ON p.id=m.property_id
    WHERE ctx.ok AND s.provider='ayrton' AND s.external_cancelled_at IS NULL
      AND s.check_in<s.check_out AND s.check_out>ctx.today AND (
        (s.record_kind='reservation' AND lower(s.external_status) IN ('booked','confirmed','reserved','in_house','checked_in'))
        OR (s.record_kind='block' AND lower(s.external_status) IN ('blocked','block')))
  ), guide AS (
    SELECT r.id AS rid,r.property_id AS unit,r.is_block AS block,r.provider,
      r.external_listing_id AS listing,r.external_reservation_id AS ref,r.checkin_date,r.checkout_date,
      r.checkout_date>ctx.today AND r.checkin_date<r.checkout_date AND r.cancelled_at IS NULL
        AND r.merged_into_reservation_id IS NULL AND NOT r.financial_only AND NOT r.sync_needs_review
        AND (r.reservation_status::text='confirmed' OR
          (r.reservation_status::text='in_progress' AND r.checkin_date<=ctx.today)) AS eligible
    FROM public.reservations r CROSS JOIN access_check ctx WHERE ctx.ok
  ), routes AS (
    SELECT sid,linked AS rid,'id' AS via,false AS conflicting_listing FROM stage WHERE linked IS NOT NULL
    UNION ALL
    SELECT s.sid,m.reservation_id,'map',m.external_listing_id IS NOT NULL AND m.external_listing_id IS DISTINCT FROM s.listing
    FROM stage s JOIN public.pms_reservation_mappings m ON m.is_active AND m.provider='ayrton'
      AND m.external_reservation_id=s.ref AND (NOT s.block OR m.external_listing_id=s.listing)
    UNION ALL
    SELECT s.sid,g.rid,'external',g.listing IS NOT NULL AND g.listing IS DISTINCT FROM s.listing
    FROM stage s JOIN guide g ON g.provider='ayrton' AND g.ref=s.ref AND (NOT s.block OR g.listing=s.listing)
  ), pairs AS (
    SELECT sid,rid,bool_or(via='id') AS by_id,bool_or(via='map') AS by_map,bool_or(via='external') AS by_ref,
      count(*) FILTER (WHERE via='map') AS maps,bool_or(conflicting_listing) AS conflict,
      count(*) OVER (PARTITION BY sid) AS targets,count(*) OVER (PARTITION BY rid) AS sources
    FROM routes GROUP BY sid,rid
  ), evaluated AS (
    SELECT s.sid,s.unit,s.block,p.rid,p.by_id,p.by_map,p.by_ref,
      g.provider IS DISTINCT FROM 'ayrton' AND g.rid IS NOT NULL AS other_provider,
      s.copies>1 OR coalesce(p.maps>1 OR p.targets>1 OR p.sources>1,false) AS duplicate,
      CASE WHEN s.unit IS NULL OR s.ref IS NULL THEN 'missing_key'
        WHEN s.copies>1 OR p.maps>1 OR p.targets>1 OR p.sources>1 THEN 'collision'
        WHEN g.rid IS NULL THEN 'absent'
        WHEN p.conflict OR s.unit IS DISTINCT FROM g.unit THEN 'property'
        WHEN g.provider='ayrton' AND ((g.listing IS NOT NULL AND g.listing<>s.listing)
          OR (g.ref IS NOT NULL AND g.ref<>s.ref)) THEN 'key'
        WHEN s.block AND NOT (p.by_map OR p.by_ref) THEN 'block_key'
        WHEN g.block IS DISTINCT FROM s.block OR g.checkin_date<>s.check_in OR g.checkout_date<>s.check_out
          OR g.eligible IS NOT TRUE THEN 'content'
        ELSE 'ok' END AS result
    FROM stage s LEFT JOIN pairs p ON p.sid=s.sid LEFT JOIN guide g ON g.rid=p.rid
  ), compared AS (
    SELECT e.sid,e.unit,e.block,bool_or(e.by_id) AS by_id,bool_or(e.by_map) AS by_map,
      bool_or(e.by_ref) AS by_ref,bool_or(e.duplicate) AS duplicate,bool_or(e.result='ok') AS coherent,
      bool_or(e.result='ok' AND e.other_provider) AS other_provider,
      bool_or(e.result IN ('key','property','block_key','missing_key')) AS key_problem,
      bool_or(e.result='content') AS content_problem,bool_or(e.result='absent') AS absent,
      e.block AND EXISTS (SELECT 1 FROM public.pms_apply_items a JOIN stage b ON b.sid=a.staging_id
        WHERE b.sid=e.sid AND a.provider='ayrton' AND a.classification='calendar_block'
          AND a.external_listing_id=b.listing AND a.external_reservation_id=b.ref) AS reviewed_block
    FROM evaluated e GROUP BY e.sid,e.unit,e.block
  ), reverse_check AS (
    SELECT g.rid,g.unit,g.block,count(e.sid) AS candidates,bool_or(e.result='ok') AS coherent,
      count(*) OVER (PARTITION BY g.unit,g.block,g.checkin_date,g.checkout_date) AS same_period
    FROM guide g LEFT JOIN evaluated e ON e.rid=g.rid AND e.block=g.block
    WHERE g.eligible GROUP BY g.rid,g.unit,g.block,g.checkin_date,g.checkout_date
  ), report AS (
    SELECT unit,'stage' AS kind,block,coherent,by_id,by_map,by_ref,other_provider,
      duplicate,key_problem,content_problem,absent,reviewed_block,false AS repeated_period FROM compared
    UNION ALL
    SELECT unit,'guide',block,coherent,false,false,false,false,candidates>1,false,false,candidates=0,false,
      unit IS NOT NULL AND same_period>1
    FROM reverse_check
    UNION ALL
    SELECT b.property_id,'stays',true,false,false,false,false,false,false,false,false,false,false,false
    FROM public.stays_fresh_sync_blocks b CROSS JOIN access_check ctx WHERE ctx.ok AND b.block_to>ctx.today
  ), totals AS (
    SELECT unit,grouping(unit) AS overall,
      count(*) FILTER (WHERE kind='stage' AND NOT block) AS collected_stays,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND by_id) AS via_id,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND by_map) AS via_mapping,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND by_ref) AS via_external,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND coherent) AS coherent_stays,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND other_provider) AS coherent_other_provider,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND absent) AS missing_in_guide,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND duplicate) AS ambiguous_stays,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND key_problem) AS stay_key_review,
      count(*) FILTER (WHERE kind='stage' AND NOT block AND content_problem) AS stay_data_review,
      count(*) FILTER (WHERE kind='guide' AND NOT block) AS guide_stays,
      count(*) FILTER (WHERE kind='guide' AND NOT block AND absent) AS guide_without_stage_key,
      count(*) FILTER (WHERE kind='guide' AND NOT block AND coherent IS NOT TRUE) AS guide_unreconciled,
      count(*) FILTER (WHERE kind='guide' AND NOT block AND duplicate) AS guide_multiple_sources,
      count(*) FILTER (WHERE kind='guide' AND NOT block AND repeated_period) AS guide_same_period,
      count(*) FILTER (WHERE kind='stage' AND block) AS collected_blocks,
      count(*) FILTER (WHERE reviewed_block) AS block_ids_in_apply_items,
      count(*) FILTER (WHERE kind='stage' AND block AND coherent) AS coherent_blocks,
      count(*) FILTER (WHERE kind='stage' AND block AND duplicate) AS ambiguous_blocks,
      count(*) FILTER (WHERE kind='guide' AND block) AS guide_blocks,
      count(*) FILTER (WHERE kind='stays') AS legacy_stays_block_rows
    FROM report GROUP BY GROUPING SETS ((unit),())
  )
  SELECT ctx.today,CASE WHEN ctx.ok THEN '7/7' ELSE 'BLOQUEADO' END AS visibility,
    CASE WHEN t.overall=1 THEN 'TOTAL' WHEN t.unit IS NULL THEN 'SEM MAPA UNICO'
      WHEN p.code ~ '^IMV-[0-9]{5}$' THEN p.code WHEN p.property_code ~ '^IMV-[0-9]{5}$' THEN p.property_code
      ELSE 'SEM CODIGO' END AS imv,
    t.collected_stays,t.via_id,t.via_mapping,t.via_external,t.coherent_stays,t.coherent_other_provider,
    t.missing_in_guide,t.ambiguous_stays,t.stay_key_review,t.stay_data_review,
    t.guide_stays,t.guide_without_stage_key,t.guide_unreconciled,t.guide_multiple_sources,t.guide_same_period,
    t.collected_blocks,t.block_ids_in_apply_items,t.coherent_blocks,t.ambiguous_blocks,
    t.guide_blocks,t.legacy_stays_block_rows,count(*) OVER () AS expected
  FROM access_check ctx LEFT JOIN totals t ON ctx.ok
  LEFT JOIN public.properties p ON p.id=t.unit ORDER BY t.overall DESC,imv
) x;
