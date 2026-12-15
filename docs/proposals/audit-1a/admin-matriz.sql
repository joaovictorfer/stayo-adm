-- Stayo Adm. Uma linha por ficha vinculada, mais o piloto mesmo sem vínculo.
-- Não usar apelido, contato ou endereço como chave. Comparar com core.sql.
-- Caso haja um novo portfólio, a contagem acompanha o banco. Não impor LIMIT 22.
WITH data AS (
 SELECT p.code,p.id,p.status,p.operational_status,p.core_property_id,p.updated_at,
        p.owner_id IS NOT NULL AS local_owner,p.core_owner_id IS NOT NULL AS core_owner,
        nullif(upper(trim(p.unit)),'') AS unit,nullif(upper(trim(p.tower)),'') AS tower,
        nullif(trim(p.condominium_name),'') AS reported_condo,c.name AS registry_condo,
        count(*) OVER (PARTITION BY p.core_property_id) AS same_link,
        count(p.core_property_id) OVER () AS all_linked,
        count(*) FILTER (WHERE p.operational_status='operacao' AND p.core_property_id IS NOT NULL)
           OVER () AS selection_size
 FROM public.implementation_projects p LEFT JOIN public.admin_condominiums c ON c.id=p.condominium_id
 WHERE p.core_property_id IS NOT NULL OR p.code IN ('IMP-00024','IMP-00023','IMP-00015')
), units AS (
 SELECT d.*, nullif(regexp_replace(translate(upper(trim(coalesce(registry_condo,reported_condo))),
   'ÁÀÃÂÉÊÍÓÕÔÚÇ','AAAAEEIOOOUC'),'[^A-Z0-9]','','g'),'') AS condo_key
 FROM data d
)
SELECT now() AS observed_at,all_linked,selection_size,code,id,status,operational_status,core_property_id,
       CASE WHEN core_property_id IS NOT NULL THEN same_link END AS uses_of_uuid,
       operational_status='operacao' AND core_property_id IS NOT NULL AS job_candidate,
       status='ativo' AND core_property_id IS NOT NULL AS payout_candidate,
       local_owner,core_owner,updated_at,
       reported_condo IS NOT NULL AS has_text,registry_condo IS NOT NULL AS has_registry,
       lower(trim(reported_condo))=lower(trim(registry_condo)) AS condo_fields_agree,
       CASE WHEN condo_key IN ('RESIDENCIALRAVENA','RAVENA') THEN 'RV'
            WHEN condo_key IN ('RESIDENCIALVENETO','VENETO') THEN 'VE' END AS complex,
       encode(sha256(convert_to(condo_key,'UTF8')),'hex') AS condo_digest,
       CASE WHEN tower ~ '^[A-Z0-9]{1,3}$' THEN tower
            WHEN tower ~ '^D *- *TREVISO$' THEN 'D-TREVISO' END AS tower,
       CASE WHEN unit ~ '^[A-Z]{0,2}[- ]?[0-9]{1,4}[- ]?[A-Z]{0,2}$' THEN unit END AS unit,
       (SELECT count(*) FROM public.payout_reservations r WHERE r.implementation_id=u.id) AS reservations,
       (SELECT count(*) FROM public.op_tasks t WHERE t.implementation_id=u.id) AS tasks,
       (SELECT count(*) FROM public.owner_workspace_links l WHERE l.implementation_id=u.id) AS publications
FROM units u ORDER BY code,id;

-- Sentinelas da leitura anterior e unicidade de cada destino, inclusive o destino de A106.
WITH expected(code,local_id,previous,expected_uuid) AS (VALUES
 ('IMP-00024','ed4f4ec5-7771-48e0-b69a-8801983b6f6a'::uuid,NULL::uuid,'179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid),
 ('IMP-00023','aa6bcfe3-daff-48a8-b5da-7968fcb68e50','828b38a7-9250-48f5-9633-6f11b4183015','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'),
 ('IMP-00015','e5c7fbb5-fc64-447a-b2af-01817517c57b','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a','828b38a7-9250-48f5-9633-6f11b4183015')
)
SELECT e.code,p.id IS NOT NULL AS match_code_and_uuid,
       p.id IS NOT NULL AND p.core_property_id IS NOT DISTINCT FROM e.previous AS previous_state,
       p.core_property_id,e.expected_uuid,
       (SELECT count(*) FROM public.implementation_projects j WHERE j.core_property_id=e.expected_uuid) AS current_uses,
       (SELECT count(*) FROM public.implementation_projects j JOIN expected x ON j.id=x.local_id
        WHERE j.owner_id=p.owner_id AND j.id<>p.id) AS other_pilot_same_local_owner
FROM expected e LEFT JOIN public.implementation_projects p ON p.code=e.code AND p.id=e.local_id ORDER BY e.code;
