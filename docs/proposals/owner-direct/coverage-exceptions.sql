-- OD-G06 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Apenas estadias atuais e futuras de OD-G05. Uma linha por grupo e total independente.
-- Cada via usa uma chave persistida. Datas, imóvel e canal só validam candidatas.
-- Contadores de alertas podem se sobrepor. Divergência de anúncio não comprova troca de imóvel.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=5 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_schema_privilege(c.relnamespace,'USAGE') AND has_table_privilege(c.oid,'SELECT')
      AND NOT row_security_active(c.oid)) AS ok,
      (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','reservations','pms_listing_mappings','pms_reservation_mappings','pms_reservation_staging')
  ), units AS (
    SELECT id,CASE WHEN code IN ('IMV-00009','IMV-00011','IMV-00018') THEN code
      WHEN property_code IN ('IMV-00009','IMV-00011','IMV-00018') THEN property_code
      ELSE 'OUTROS' END AS grp FROM public.properties
  ), listings AS (
    SELECT external_listing_id,property_id,count(*) OVER (PARTITION BY external_listing_id) AS n
    FROM public.pms_listing_mappings
    WHERE provider='ayrton' AND is_active AND mapping_status='mapped' AND nullif(btrim(external_listing_id),'') IS NOT NULL
  ), channels(raw,canonical) AS (
    VALUES ('airbnb','airbnb'),('booking','booking'),('booking.com','booking'),('direta','direta'),
      ('direto','direta'),('direct','direta'),('decolar','decolar'),('decolar.com','decolar')
  ), stage AS (
    SELECT s.id AS sid,s.matched_reservation_id AS linked,s.external_listing_id AS listing,
      nullif(s.external_reservation_id,'') AS ref,s.check_in,s.check_out,u.id AS unit,c.canonical AS channel,
      CASE WHEN lower(s.external_status) IN ('in_house','checked_in') THEN 'in_progress' ELSE 'confirmed' END AS state,
      count(*) OVER (PARTITION BY s.external_reservation_id) AS copies
    FROM public.pms_reservation_staging s CROSS JOIN access_check ctx
    LEFT JOIN listings m ON m.external_listing_id=s.external_listing_id AND m.n=1
    LEFT JOIN units u ON u.id=m.property_id LEFT JOIN channels c ON c.raw=lower(btrim(s.channel))
    WHERE ctx.ok AND s.provider='ayrton' AND s.external_cancelled_at IS NULL AND s.record_kind='reservation'
      AND s.check_in<s.check_out AND s.check_out>ctx.today
      AND lower(s.external_status) IN ('booked','confirmed','reserved','in_house','checked_in')
  ), guide AS (
    SELECT r.id AS rid,r.property_id AS unit,r.provider,r.external_listing_id AS listing,
      r.external_reservation_id AS ref,r.checkin_date,r.checkout_date,r.reservation_status::text AS state,
      r.finance_excluded,r.sync_needs_review,r.is_block,r.financial_only,r.merged_into_reservation_id IS NOT NULL AS merged,
      r.cancelled_at IS NOT NULL OR r.reservation_status::text='cancelled' AS cancelled,
      r.checkout_date>ctx.today AND r.checkin_date<r.checkout_date AND r.cancelled_at IS NULL AND NOT r.is_block
        AND r.merged_into_reservation_id IS NULL AND NOT r.financial_only AND NOT r.sync_needs_review
        AND (r.reservation_status::text='confirmed' OR
          (r.reservation_status::text='in_progress' AND r.checkin_date<=ctx.today)) AS eligible,
      c.canonical AS channel,o.canonical AS origin,
      lower(coalesce(r.source_origin,'')) LIKE 'ayrton%' AS from_ayrton,
      lower(coalesce(r.source_origin,'')) LIKE 'manual%' AS from_manual
    FROM public.reservations r CROSS JOIN access_check ctx
    LEFT JOIN channels c ON c.raw=lower(btrim(r.channel))
    LEFT JOIN channels o ON o.raw=lower(btrim(r.source_channel)) WHERE ctx.ok
  ), routes AS (
    SELECT sid,linked AS rid,'id' AS via,NULL::text AS mapped_listing FROM stage WHERE linked IS NOT NULL
    UNION ALL
    SELECT s.sid,m.reservation_id,'map',m.external_listing_id FROM stage s
    JOIN public.pms_reservation_mappings m ON m.provider='ayrton' AND m.is_active AND m.external_reservation_id=s.ref
    UNION ALL
    SELECT s.sid,g.rid,'external',NULL::text FROM stage s JOIN guide g ON g.provider='ayrton' AND g.ref=s.ref
  ), pairs AS (
    SELECT s.sid,k.rid,bool_or(k.via='id') AS by_id,bool_or(k.via='external') AS by_ref,
      count(*) FILTER (WHERE k.via='map') AS maps,
      bool_or(k.mapped_listing IS NOT NULL AND k.mapped_listing<>s.listing) AS old_map,
      bool_or(k.mapped_listing<>s.listing AND l.property_id=s.unit) AS map_same,
      bool_or(k.mapped_listing<>s.listing AND l.property_id<>s.unit) AS map_other,
      bool_or(k.mapped_listing<>s.listing AND l.property_id IS NULL) AS map_unresolved,
      count(*) OVER (PARTITION BY k.rid) AS seen
    FROM routes k JOIN stage s ON k.sid=s.sid
    LEFT JOIN listings l ON l.external_listing_id=k.mapped_listing AND l.n=1 GROUP BY s.sid,k.rid
  ), compared AS (
    SELECT s.sid,s.unit,s.copies,p.rid,p.by_id,p.by_ref,p.maps,p.old_map,p.map_same,p.map_other,p.map_unresolved,
      g.eligible AND g.unit=s.unit AND g.checkin_date=s.check_in AND g.checkout_date=s.check_out AS fits,
      g.eligible AND g.unit IS DISTINCT FROM s.unit AS wrong_unit,
      g.eligible AND (g.checkin_date<>s.check_in OR g.checkout_date<>s.check_out) AS wrong_dates,
      g.rid IS NOT NULL AND NOT g.eligible AS inactive,
      g.merged OR g.cancelled OR g.financial_only OR g.is_block OR g.sync_needs_review AS flagged,
      p.seen>1 AS reused,g.listing=s.listing AS same_listing,g.ref=s.ref AS same_ref,
      g.provider='ayrton' AS same_provider,g.state=s.state AS same_status,
      g.channel=g.origin AND g.channel=s.channel AS same_channel,
      g.channel IS NULL OR g.origin IS NULL OR s.channel IS NULL AS unknown_channel,
      g.channel<>g.origin OR g.channel<>s.channel OR g.origin<>s.channel AS channel_conflict
    FROM stage s LEFT JOIN pairs p ON p.sid=s.sid LEFT JOIN guide g ON g.rid=p.rid
  ), per_stay AS (
    SELECT sid,unit,count(rid) AS candidates,count(*) FILTER (WHERE fits) AS exact_matches,
      bool_or(fits AND by_id) AS id_ok,bool_or(fits AND by_ref) AS external_ok,bool_or(fits AND maps>0) AS map_ok,
      bool_or(fits AND same_status) AS status_ok,bool_or(fits AND same_channel) AS channel_ok,
      bool_or(fits AND unknown_channel) AS missing_channel,bool_or(fits AND channel_conflict) AS channel_diff,
      bool_or(fits AND same_listing AND same_ref AND same_provider) AS current_origin,
      bool_or(fits AND old_map) AS other_listing,bool_or(fits AND map_same) AS listing_same_unit,
      bool_or(fits AND map_other) AS listing_other_unit,bool_or(fits AND map_unresolved) AS listing_unresolved,
      bool_or(wrong_unit) AS other_unit,bool_or(wrong_dates) AS other_dates,bool_or(inactive) AS inactive_candidate,
      bool_or(flagged) AS flagged_candidate,bool_or(maps>1) AS multiple_maps,bool_or(reused) AS reused_target,
      bool_or(copies>1) AS repeated_source
    FROM compared GROUP BY sid,unit
  ), per_guide AS (
    SELECT g.unit,g.channel=g.origin AS known_channel,g.finance_excluded,g.from_manual,
      g.from_ayrton OR g.provider='ayrton' AS ayrton_origin,
      EXISTS (SELECT 1 FROM compared c WHERE c.rid=g.rid) AS has_key,
      EXISTS (SELECT 1 FROM compared c WHERE c.rid=g.rid AND c.fits) AS reconciled,
      EXISTS (SELECT 1 FROM public.pms_reservation_mappings m
        WHERE m.provider='ayrton' AND m.reservation_id=g.rid AND m.is_active) AS active_map,
      EXISTS (SELECT 1 FROM public.pms_reservation_staging h WHERE h.provider='ayrton' AND h.record_kind='reservation'
        AND (h.matched_reservation_id=g.rid OR (g.provider='ayrton' AND h.external_reservation_id=g.ref))) AS any_period
    FROM guide g WHERE g.eligible
  ), source_counts AS (
    SELECT CASE WHEN grouping(u.grp)=1 THEN 'TOTAL' ELSE coalesce(u.grp,'SEM MAPA') END AS grp,
      count(*) AS collected,count(*) FILTER (WHERE exact_matches=1) AS one_fit,
      count(*) FILTER (WHERE exact_matches=0) AS none_fit,count(*) FILTER (WHERE exact_matches>1) AS multiple_fit,
      count(*) FILTER (WHERE id_ok) AS matched_ok,count(*) FILTER (WHERE external_ok) AS external_ok,
      count(*) FILTER (WHERE map_ok) AS mapping_ok,count(*) FILTER (WHERE current_origin) AS same_origin_keys,
      count(*) FILTER (WHERE status_ok) AS same_status,count(*) FILTER (WHERE channel_ok) AS same_channel,
      count(*) FILTER (WHERE missing_channel) AS unknown_channel,count(*) FILTER (WHERE channel_diff) AS conflicting_channel,
      count(*) FILTER (WHERE other_listing) AS different_map_listing,
      count(*) FILTER (WHERE listing_same_unit) AS map_same_unit,count(*) FILTER (WHERE listing_other_unit) AS map_other_unit,
      count(*) FILTER (WHERE listing_unresolved) AS map_unresolved,
      count(*) FILTER (WHERE other_unit) AS candidate_other_unit,count(*) FILTER (WHERE other_dates) AS candidate_other_dates,
      count(*) FILTER (WHERE candidates>1) AS multiple_targets,count(*) FILTER (WHERE multiple_maps) AS multiple_maps,
      count(*) FILTER (WHERE reused_target) AS reused_target,count(*) FILTER (WHERE repeated_source) AS repeated_source,
      count(*) FILTER (WHERE inactive_candidate) AS inactive_target,count(*) FILTER (WHERE flagged_candidate) AS flagged_target
    FROM per_stay s LEFT JOIN units u ON u.id=s.unit GROUP BY GROUPING SETS ((u.grp),())
  ), guide_counts AS (
    SELECT CASE WHEN grouping(u.grp)=1 THEN 'TOTAL' ELSE coalesce(u.grp,'SEM MAPA') END AS grp,
      count(*) AS guide_stays,count(*) FILTER (WHERE reconciled) AS distinct_fit,
      count(*) FILTER (WHERE finance_excluded) AS omitted_by_admin,
      count(*) FILTER (WHERE NOT has_key) AS extra,count(*) FILTER (WHERE NOT has_key AND known_channel) AS extra_channel,
      count(*) FILTER (WHERE NOT has_key AND ayrton_origin) AS extra_ayrton,
      count(*) FILTER (WHERE NOT has_key AND from_manual) AS extra_manual,
      count(*) FILTER (WHERE NOT has_key AND active_map) AS extra_mapping,
      count(*) FILTER (WHERE NOT has_key AND any_period) AS extra_any_stage
    FROM per_guide g LEFT JOIN units u ON u.id=g.unit GROUP BY GROUPING SETS ((u.grp),())
  ), grouped AS (
    SELECT grp AS imv,to_jsonb(s)-'grp' AS source_counts,to_jsonb(g)-'grp' AS guide_counts
    FROM source_counts s FULL JOIN guide_counts g USING (grp)
  )
  SELECT ctx.today,CASE WHEN ctx.ok THEN '5/5' ELSE 'BLOQUEADO' END AS visibility,
    a.imv,a.source_counts,a.guide_counts,count(*) OVER () AS expected
  FROM access_check ctx LEFT JOIN grouped a ON ctx.ok ORDER BY a.imv
) x;
