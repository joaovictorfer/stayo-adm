-- OD-A02 • Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2
-- Leitura de conferência. As chaves abreviadas só servem ao cruzamento em memória
-- com OD-G02 no mesmo dia civil. Nunca usar o financeiro para inferir ocupação.
SELECT x.* FROM (
  WITH access_check AS (
    SELECT count(*)=4 AND NOT pg_is_in_recovery() AND bool_and(c.relkind IN ('r','p')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS ok
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND c.relname IN ('implementation_projects','implementation_owners','owner_records','payout_reservations')
  ), context AS (
    SELECT ok, (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS today FROM access_check
  ), parties AS (
    SELECT p.id, count(o.id)=1 AND bool_and(o.owner_id=p.owner_id AND o.role='proprietario') AS sole
    FROM public.implementation_projects p
    LEFT JOIN public.implementation_owners o ON o.implementation_id=p.id GROUP BY p.id
  ), ledger AS (
    SELECT r.implementation_id, count(*) AS saved,
      count(*) FILTER (WHERE r.central_reservation_id IS NULL) AS manual,
      array_agg(left(encode(sha256(convert_to(lower(r.central_reservation_id::text),'UTF8')),'hex'),24)
        || '.' || left(encode(sha256(convert_to(lower(r.central_reservation_id::text)||'|'||
          r.checkin_date::date::text||'|'||r.checkout_date::date::text,'UTF8')),'hex'),16)
        ORDER BY r.central_reservation_id)
        FILTER (WHERE r.central_reservation_id IS NOT NULL AND r.checkout_date::date>ctx.today) AS current_refs
    FROM public.payout_reservations r CROSS JOIN context ctx WHERE ctx.ok GROUP BY r.implementation_id
  )
  SELECT ctx.today, p.code AS imp,
    left(encode(sha256(convert_to(p.core_property_id::text,'UTF8')),'hex'),24) AS property_key,
    p.operational_status='operacao' AS operational,p.status='ativo' AS active,
    p.owner_id IS NOT NULL AS assigned,o.lifecycle_status='ativo' AS person_active, a.sole,
    p.core_owner_id IS NOT NULL AS project_identity, o.core_owner_id IS NOT NULL AS person_identity,
    (o.core_owner_id=p.core_owner_id) IS TRUE AS same_person, coalesce(l.saved,0) AS saved,
    coalesce(l.manual,0) AS manual, coalesce(l.current_refs,'{}'::text[]) AS current_refs,
    count(*) OVER () AS expected
  FROM public.implementation_projects p CROSS JOIN context ctx
  LEFT JOIN public.owner_records o ON o.id=p.owner_id
  JOIN parties a ON a.id=p.id LEFT JOIN ledger l ON l.implementation_id=p.id
  WHERE ctx.ok ORDER BY p.code
) x;
