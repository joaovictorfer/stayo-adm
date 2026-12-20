-- OD-G08 • Stayo App 75d7c43f-433a-4f45-80da-6ff00330bfc9
-- Medir contradições de cancelamento. Resultado técnico sem UUID, nome, data da
-- estadia ou canal. Um indicador de revisão não permite alterar o estado oficial.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=4 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS ok,
      (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN
      ('properties','reservations','pms_reservation_staging','pms_reservation_mappings')
  ), cases AS (
    SELECT r.id, CASE WHEN p.code ~ '^IMV-[0-9]{5}$' THEN p.code
       WHEN p.property_code ~ '^IMV-[0-9]{5}$' THEN p.property_code END AS imv,
      r.provider='ayrton' AND r.external_reservation_id=s.external_reservation_id AS same_ref,
      r.id=s.matched_reservation_id AS same_match,
      EXISTS (SELECT FROM public.pms_reservation_mappings m WHERE m.reservation_id=r.id
        AND m.provider='ayrton' AND m.is_active AND m.external_reservation_id=s.external_reservation_id) AS same_mapping,
      s.external_listing_id=r.external_listing_id AS same_listing,
      s.check_in=r.checkin_date AND s.check_out=r.checkout_date AS same_dates,
      s.external_cancelled_at IS NOT NULL AS cancellation_timestamp
    FROM public.reservations r CROSS JOIN access_check ctx
    JOIN public.properties p ON p.id=r.property_id
    JOIN public.pms_reservation_staging s ON s.provider='ayrton' AND s.record_kind='reservation'
      AND (s.matched_reservation_id=r.id OR (r.provider='ayrton' AND s.external_reservation_id=r.external_reservation_id)
        OR EXISTS (SELECT FROM public.pms_reservation_mappings m WHERE m.reservation_id=r.id
          AND m.provider='ayrton' AND m.is_active AND m.external_reservation_id=s.external_reservation_id))
    WHERE ctx.ok AND r.checkout_date>ctx.today AND r.checkin_date<r.checkout_date AND r.cancelled_at IS NULL
      AND NOT r.is_block AND r.merged_into_reservation_id IS NULL AND NOT r.financial_only AND NOT r.sync_needs_review
      AND (r.reservation_status::text='confirmed' OR
           (r.reservation_status::text='in_progress' AND r.checkin_date<=ctx.today))
      AND (s.external_cancelled_at IS NOT NULL OR lower(s.external_status)
        IN ('canceled','cancelled','cancelada','canceladas','cancel'))
  )
  SELECT ctx.ok,ctx.today,count(c.id) OVER () AS conflicts, c.imv,c.same_ref,c.same_match,c.same_mapping,
    c.same_listing,c.same_dates,c.cancellation_timestamp,
    encode(sha256(convert_to('guide-review:v1:'||c.id::text,'UTF8')),'hex') AS review_key
  FROM access_check ctx LEFT JOIN cases c ON ctx.ok
) x;
