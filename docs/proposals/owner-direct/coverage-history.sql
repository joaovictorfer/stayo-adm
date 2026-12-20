-- OD-G07 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Estadia atual de IMV-00009. Conferir cancelamento, ausência ou divergência de
-- período na coleta pelo identificador persistido. Nunca substituir datas manualmente.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=4 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS ok,
      (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','reservations','pms_reservation_staging','pms_reservation_mappings')
  ), guide AS (
    SELECT r.id, r.external_reservation_id AS ref, r.external_listing_id AS listing,
       r.checkin_date, r.checkout_date, r.manual_dates_override
    FROM public.reservations r JOIN public.properties p ON p.id=r.property_id CROSS JOIN access_check ctx
    WHERE ctx.ok AND 'IMV-00009' IN (p.code,p.property_code)
      AND r.checkout_date>ctx.today AND r.checkin_date<r.checkout_date AND r.cancelled_at IS NULL
      AND NOT r.is_block AND r.merged_into_reservation_id IS NULL AND NOT r.financial_only AND NOT r.sync_needs_review
      AND (r.reservation_status::text='confirmed' OR
           (r.reservation_status::text='in_progress' AND r.checkin_date<=ctx.today))
  ), paired AS (
    SELECT g.id, g.manual_dates_override, s.id AS sid,
      s.external_cancelled_at IS NOT NULL OR lower(s.external_status)
        IN ('canceled','cancelled','cancelada','canceladas','cancel') AS cancelled,
      s.check_in=g.checkin_date AND s.check_out=g.checkout_date AS same_dates,
      s.external_listing_id=g.listing AS same_listing,
      s.check_out<=ctx.today AS past,
      lower(s.external_status) IN ('booked','confirmed','reserved','in_house','checked_in') AS open,
      lower(s.external_status) IN ('checked_out','finished') AS closed
    FROM guide g CROSS JOIN access_check ctx
    LEFT JOIN public.pms_reservation_staging s ON s.provider='ayrton' AND s.record_kind='reservation'
      AND (s.matched_reservation_id=g.id OR (s.external_reservation_id=g.ref AND g.ref<>'')
        OR EXISTS (SELECT FROM public.pms_reservation_mappings m WHERE m.reservation_id=g.id
          AND m.provider='ayrton' AND m.is_active AND m.external_reservation_id=s.external_reservation_id))
  )
  SELECT ctx.ok,ctx.today,count(DISTINCT id) AS in_guide,count(DISTINCT sid) AS origins,
    count(*) FILTER (WHERE cancelled) AS cancelled_in_stage,
    count(*) FILTER (WHERE past) AS past_in_stage,count(*) FILTER (WHERE closed) AS closed_in_stage,
    count(*) FILTER (WHERE open AND NOT cancelled) AS open_in_stage,
    count(*) FILTER (WHERE NOT same_dates) AS different_dates,
    count(*) FILTER (WHERE NOT same_listing) AS different_listing,
    count(*) FILTER (WHERE manual_dates_override IS TRUE) AS manual_dates
  FROM access_check ctx LEFT JOIN paired ON ctx.ok GROUP BY ctx.ok,ctx.today
) x;
