-- OD-G03 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Contagens de linhas da coleta Ayrton com saída após hoje em Brasília.
-- Saída ausente fica em revisão. O último ciclo pode abranger um só anúncio.
-- Não contar candidatas como reservas únicas nem usar ausência como prova de noite livre.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=6 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_schema_privilege(c.relnamespace,'USAGE') AND has_table_privilege(c.oid,'SELECT')
      AND NOT row_security_active(c.oid)) AS ok,
      (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','reservations','pms_listing_mappings','pms_reservation_mappings',
       'pms_reservation_staging','pms_sync_runs')
  ), cycles AS (
    SELECT started_at,
      CASE WHEN status IN ('completed','partial','running','failed') THEN status ELSE 'other' END AS state,
      CASE WHEN (totals->>'listings_total') ~ '^[0-9]{1,8}$' THEN (totals->>'listings_total')::int END AS listings,
      max(started_at) FILTER (WHERE status='partial') OVER () AS last_partial,
      count(*) OVER (PARTITION BY started_at) AS tied
    FROM public.pms_sync_runs
    WHERE provider='ayrton' AND run_type IN ('calendar_resync','initial_load')
    ORDER BY started_at DESC LIMIT 1
  ), maps AS (
    SELECT external_listing_id,property_id,count(*) OVER (PARTITION BY external_listing_id) AS links
    FROM public.pms_listing_mappings
    WHERE provider='ayrton' AND is_active AND mapping_status='mapped' AND nullif(btrim(external_listing_id),'') IS NOT NULL
  ), source AS (
    SELECT s.id,s.matched_reservation_id,s.external_listing_id AS listing,
      nullif(s.external_reservation_id,'') AS ref,s.check_in,s.check_out,s.record_kind,p.id AS unit,
      ctx.today,count(*) OVER (PARTITION BY s.external_listing_id,s.external_reservation_id) AS copies,
      CASE WHEN s.external_cancelled_at IS NOT NULL OR lower(s.external_status)
          IN ('canceled','cancelled','cancelada','canceladas','cancel') THEN 'cancelled'
        WHEN s.check_in IS NULL OR s.check_out IS NULL OR s.check_in>=s.check_out THEN 'review'
        WHEN s.record_kind='block' AND lower(s.external_status) IN ('blocked','block') THEN 'block'
        WHEN s.record_kind='reservation' AND lower(s.external_status)
          IN ('booked','confirmed','reserved','in_house','checked_in') THEN 'stay'
        ELSE 'review' END AS state
    FROM public.pms_reservation_staging s CROSS JOIN access_check ctx
    LEFT JOIN maps m ON m.external_listing_id=s.external_listing_id AND m.links=1
    LEFT JOIN public.properties p ON p.id=m.property_id
    WHERE ctx.ok AND s.provider='ayrton' AND (s.check_out>ctx.today OR s.check_out IS NULL)
  ), candidates AS (
    -- O ID externo de um bloqueio pode repetir em anúncios diferentes.
    SELECT id,matched_reservation_id AS rid FROM source WHERE matched_reservation_id IS NOT NULL
    UNION
    SELECT s.id,m.reservation_id FROM source s JOIN public.pms_reservation_mappings m
      ON m.provider='ayrton' AND m.is_active AND m.external_listing_id=s.listing AND m.external_reservation_id=s.ref
    UNION
    SELECT s.id,r.id FROM source s JOIN public.reservations r
      ON r.provider='ayrton' AND r.external_listing_id=s.listing AND r.external_reservation_id=s.ref
  ), checked AS (
    SELECT id,rid,row_number() OVER (PARTITION BY id ORDER BY rid) AS position_in_set,
      count(*) OVER (PARTITION BY id) AS matches,count(*) OVER (PARTITION BY rid) AS reused
    FROM candidates
  ), audit AS (
    SELECT s.id,s.unit,s.state,
      CASE WHEN s.unit IS NULL THEN 'no_map'
        WHEN s.state='review' THEN 'review'
        WHEN s.ref IS NULL OR s.copies<>1 OR c.matches>1 OR c.reused>1 THEN 'key'
        WHEN r.id IS NULL THEN 'missing'
        WHEN r.property_id IS DISTINCT FROM s.unit OR r.external_listing_id IS DISTINCT FROM s.listing
          OR r.external_reservation_id IS DISTINCT FROM s.ref OR r.provider IS DISTINCT FROM 'ayrton' THEN 'key'
        WHEN r.checkin_date IS DISTINCT FROM s.check_in OR r.checkout_date IS DISTINCT FROM s.check_out
          OR r.is_block IS DISTINCT FROM (s.record_kind='block') THEN 'dates_or_type'
        WHEN r.cancelled_at IS NOT NULL OR r.merged_into_reservation_id IS NOT NULL OR r.financial_only
          OR r.sync_needs_review OR NOT (r.reservation_status::text='confirmed'
            OR (r.reservation_status::text='in_progress' AND r.checkin_date<=s.today)) THEN 'status'
        ELSE 'ok' END AS result
    FROM source s LEFT JOIN checked c ON s.id=c.id AND c.position_in_set=1
    LEFT JOIN public.reservations r ON r.id=c.rid
  ), summary AS (
    SELECT unit,grouping(unit) AS overall,count(*) AS collected,
      count(*) FILTER (WHERE state='stay') AS stays,
      count(*) FILTER (WHERE state='stay' AND result<>'ok') AS pending_stays,
      count(*) FILTER (WHERE state='block') AS blocks,
      count(*) FILTER (WHERE state='block' AND result<>'ok') AS pending_blocks,
      count(*) FILTER (WHERE state='cancelled') AS cancelled,
      count(*) FILTER (WHERE state='review') AS unknown_state_or_dates,
      count(*) FILTER (WHERE result='no_map') AS no_unique_map,
      count(*) FILTER (WHERE state IN ('stay','block') AND result='missing') AS no_match,
      count(*) FILTER (WHERE state IN ('stay','block') AND result='key') AS key_or_property,
      count(*) FILTER (WHERE state IN ('stay','block') AND result='dates_or_type') AS dates_or_type,
      count(*) FILTER (WHERE state IN ('stay','block') AND result='status') AS status_or_review
    FROM audit GROUP BY GROUPING SETS ((unit),())
  )
  SELECT ctx.today, CASE WHEN ctx.ok THEN '6/6' ELSE 'BLOQUEADO' END AS visibility,
    CASE WHEN a.overall=1 THEN 'TOTAL' WHEN a.unit IS NULL THEN 'SEM MAPA UNICO'
      WHEN p.code ~ '^IMV-[0-9]{5}$' THEN p.code WHEN p.property_code ~ '^IMV-[0-9]{5}$' THEN p.property_code
      ELSE 'SEM CODIGO' END AS imv,
    a.collected,a.stays,a.pending_stays,a.blocks,a.pending_blocks,a.cancelled,a.unknown_state_or_dates,
    a.no_unique_map,a.no_match,a.key_or_property,a.dates_or_type,a.status_or_review,
    c.started_at AS cycle_start,CASE WHEN c.tied=1 THEN c.state WHEN c.tied>1 THEN 'ambiguous' END AS cycle_status,
    CASE WHEN c.tied=1 THEN c.listings END AS cycle_listings,c.last_partial,
    count(*) OVER () AS expected
  FROM access_check ctx LEFT JOIN summary a ON ctx.ok
  LEFT JOIN public.properties p ON p.id=a.unit LEFT JOIN cycles c ON a.overall=1
  ORDER BY a.overall DESC,imv
) x;
