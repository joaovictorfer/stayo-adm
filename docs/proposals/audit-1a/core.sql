-- Stayo App / Core. Não executar no Stayo Adm. Conferir projeto, visibilidade e catálogo.
-- A API de reservas exclui finance_excluded e não garante cobertura de histórico.
-- Uma linha por UUID, inclusive inativos. Dados incompletos exigem inspeção individual.
WITH props AS (
 SELECT p.*,nullif(regexp_replace(translate(upper(trim(p.condominium)),
    'ÁÀÃÂÉÊÍÓÕÔÚÇ','AAAAEEIOOOUC'),'[^A-Z0-9]','','g'),'') AS condo_key,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d
 FROM public.properties p
)
SELECT now() AS observed_at,count(*) OVER () AS property_count,p.id,
       CASE WHEN upper(p.code) ~ '^[A-Z]{2,5}-[A-Z0-9-]{2,9}$' THEN p.code END AS code,
       CASE WHEN upper(p.property_code) ~ '^[A-Z]{2,5}-[A-Z0-9-]{2,9}$' THEN p.property_code END AS property_code,
       count(*) OVER (PARTITION BY p.code) AS same_code,
       count(*) OVER (PARTITION BY p.property_code) AS same_property_code,p.status,
       CASE WHEN condo_key IN ('RESIDENCIALRAVENA','RAVENA') THEN 'RV'
            WHEN condo_key IN ('RESIDENCIALVENETO','VENETO') THEN 'VE' END AS complex,
       p.condominium_id IS NOT NULL AS has_condo_reference,
       encode(sha256(convert_to(condo_key,'UTF8')),'hex') AS condo_digest,
       CASE WHEN upper(trim(p.tower)) ~ '^[A-Z0-9]{1,3}$' THEN upper(trim(p.tower))
            WHEN upper(trim(p.tower)) ~ '^D *- *TREVISO$' THEN 'D-TREVISO' END AS tower,
       CASE WHEN upper(trim(p.block)) ~ '^[A-Z0-9]{1,3}$' THEN upper(trim(p.block))
            WHEN upper(trim(p.block)) ~ '^D *- *TREVISO$' THEN 'D-TREVISO' END AS block,
       CASE WHEN upper(trim(p.apartment_number)) ~ '^[A-Z]{0,2}[- ]?[0-9]{1,4}[- ]?[A-Z]{0,2}$'
            THEN upper(trim(p.apartment_number)) END AS unit,
       CASE WHEN upper(trim(p.unit_label)) ~ '^[A-Z]{0,2}[- ]?[0-9]{1,4}[- ]?[A-Z]{0,2}$'
            THEN upper(trim(p.unit_label)) END AS unit_label,
       p.owner_id IS NOT NULL AS legacy_owner, a.*
FROM props p CROSS JOIN LATERAL (
 SELECT count(*) AS all_relationships,
        count(*) FILTER (WHERE op.status='ativo') AS canonical_filter,
        count(*) FILTER (WHERE op.status='active') AS alternate_state,
        count(*) FILTER (WHERE op.status='ativo' AND
           (o.id IS NULL OR NOT o.is_active OR o.deleted_at IS NOT NULL)) AS missing_or_inactive,
        count(*) FILTER (WHERE op.status='ativo' AND
           (op.start_date IS NULL OR op.end_date<op.start_date)) AS dates_to_verify,
        count(DISTINCT op.owner_id) FILTER (WHERE op.status='ativo' AND o.is_active AND o.deleted_at IS NULL
          AND op.start_date<=p.d AND (op.end_date IS NULL OR op.end_date>=p.d)) AS dated_owners,
        count(*) FILTER (WHERE op.status='ativo' AND op.role='proprietario') AS owner_role,
        count(*) FILTER (WHERE op.status='ativo' AND op.role='coproprietario') AS coowner_role,
        count(*) FILTER (WHERE op.status='ativo' AND op.role='representante') AS representative_role,
        count(*) FILTER (WHERE op.status='ativo' AND op.role NOT IN
           ('proprietario','coproprietario','representante')) AS unclassified_role,
        count(*) FILTER (WHERE op.status='ativo' AND op.receives_payout) AS recipients
 FROM public.owner_properties op LEFT JOIN public.owners o ON o.id=op.owner_id WHERE op.property_id=p.id
) a ORDER BY p.id;

-- Inclui registros sem correspondência. A data é um critério adicional de conferência.
SELECT count(*) AS links,count(DISTINCT op.property_id) AS properties,
       count(*) FILTER (WHERE p.id IS NULL) AS missing_property,
       count(*) FILTER (WHERE o.id IS NULL) AS missing_owner
FROM public.owner_properties op LEFT JOIN public.properties p ON p.id=op.property_id
LEFT JOIN public.owners o ON o.id=op.owner_id;

-- Todas as competências por check-in no Core. Classes podem se sobrepor.
WITH target(code,id) AS (VALUES
 ('RV-A106','179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid),
 ('RV-A206','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'),
 ('VE-D306','828b38a7-9250-48f5-9633-6f11b4183015'))
SELECT t.code,to_char(r.checkin_date,'YYYY-MM') AS checkin_month,count(r.id) AS rows_seen,
       count(*) FILTER (WHERE r.is_block) AS blocks,
       count(*) FILTER (WHERE r.finance_excluded) AS excluded,
       count(*) FILTER (WHERE r.financial_only) AS financial_only,
       count(*) FILTER (WHERE r.reservation_status='cancelled' OR r.cancelled_at IS NOT NULL) AS cancelled,
       count(r.merged_into_reservation_id) AS merged
FROM target t LEFT JOIN public.reservations r ON r.property_id=t.id GROUP BY 1,2 ORDER BY 1,2;
