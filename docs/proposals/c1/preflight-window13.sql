-- C1.3 · Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2. Antes de instalar.
-- W1. Distinguir autoridade efetiva sobre Storage, ACL padrão e poder de leitura.
SELECT statement_timestamp() AS observed_at, current_user AS reader, r.rolsuper, r.rolbypassrls,
  pg_get_userbyid(c.relowner) AS storage_owner,
  pg_has_role(c.relowner,'USAGE') AS storage_owner_rights,
  pg_has_role(c.relowner,'MEMBER') AS storage_member,
  pg_has_role(c.relowner,'SET') AS storage_set_allowed,
  has_table_privilege(c.oid,'TRIGGER') AS storage_trigger,
  (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND proname='import_owner_v1') AS import_1a_overloads,
  (SELECT jsonb_agg(jsonb_build_array(pg_get_userbyid(d.defaclrole),
     coalesce(n.nspname,'global'),CASE WHEN a.grantee=0 THEN 'PUBLIC'
       ELSE pg_get_userbyid(a.grantee) END) ORDER BY d.defaclrole,d.defaclnamespace,a.grantee)
    FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclobjtype='f' AND d.defaclnamespace IN (0,'public'::regnamespace)
      AND a.privilege_type='EXECUTE') AS defaults_execute,
  (SELECT jsonb_agg(jsonb_build_array(evtname,evtevent,evtenabled) ORDER BY evtname)
    FROM pg_event_trigger WHERE evtenabled<>'D') AS ddl_events,
  NOT row_security_active('public.audit_logs'::regclass)
     AND has_table_privilege('public.audit_logs','SELECT') AS audit_visible,
  NOT row_security_active('public.stayo_charges'::regclass)
     AND has_table_privilege('public.stayo_charges','SELECT') AS charges_visible
FROM pg_roles r CROSS JOIN pg_class c WHERE r.rolname=current_user AND c.oid='storage.objects'::regclass;

-- W2. Somente após W1 integral. Vínculo de conta é indício, não origem do documento.
-- Nenhum dado livre, token, valor, chave primária ou conteúdo de documento na saída.
WITH pilot AS (
  SELECT id,owner_id FROM public.implementation_projects WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
), evidence AS (
  SELECT (c.state='open' AND c.revoked_at IS NULL AND c.expires_at>now()
     AND length(c.token_hash)=64 AND c.snapshot IS NOT NULL) IS TRUE AS eligible,
    c.implementation_id IN (SELECT id FROM pilot) AS current_pilot,
    c.draft->>'implementationId' IS NOT NULL AS draft_reference,
    c.draft->>'implementationId' IN (SELECT id::text FROM pilot) AS draft_pilot,
    c.owner_id IN (SELECT owner_id FROM pilot UNION SELECT m.owner_id FROM public.implementation_owners m
      JOIN pilot p ON p.id=m.implementation_id) AS person_overlap,
    EXISTS (SELECT FROM public.audit_logs a WHERE a.entity_id=c.id) AS audit_by_charge,
    EXISTS (SELECT FROM public.audit_logs a WHERE a.entity_id=c.id AND
      coalesce(a.metadata->>'implementation_id',a.metadata->>'implementationId') IN
        (SELECT id::text FROM pilot)) AS audit_pilot,
    EXISTS (SELECT FROM public.audit_logs a WHERE a.entity_id IN (SELECT id FROM pilot)
      AND coalesce(a.metadata->>'charge_id',a.metadata->>'chargeId')=c.id::text) AS audit_by_project
  FROM public.stayo_charges c
)
SELECT statement_timestamp() AS observed_at, eligible,count(*) AS charges,
 count(*) FILTER(WHERE current_pilot) AS current_pilot,
 count(*) FILTER(WHERE draft_reference) AS draft_reference,
 count(*) FILTER(WHERE draft_pilot) AS draft_pilot,
 count(*) FILTER(WHERE person_overlap) AS person_overlap,
 count(*) FILTER(WHERE audit_by_charge) AS audit_by_charge,
 count(*) FILTER(WHERE audit_pilot) AS audit_pilot,
 count(*) FILTER(WHERE audit_by_project) AS audit_by_project
FROM evidence GROUP BY eligible ORDER BY eligible;
