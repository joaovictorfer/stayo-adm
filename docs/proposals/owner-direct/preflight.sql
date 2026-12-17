-- OD-01 • Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2
-- Somente contagens e catálogo. Não ler identificadores, documentos, tokens ou valores.
WITH tables AS (
  SELECT c.oid, c.relname, c.relrowsecurity, c.relkind FROM pg_catalog.pg_class c
  WHERE c.relnamespace='public'::regnamespace AND c.relname IN
    ('owner_records','implementation_projects','implementation_owners','owner_workspace_links','audit_logs','admin_profiles')
), access AS (
  SELECT count(*)=6 AND NOT pg_is_in_recovery() AND bool_and(relkind='r'
    AND has_table_privilege(oid,'SELECT') AND NOT row_security_active(oid)) AS integral,
    count(*) FILTER (WHERE relrowsecurity) AS rls,
    bool_and(has_table_privilege('service_role',oid,'SELECT')) AS service_read
  FROM tables
), coverage AS (
  SELECT count(*) AS owners, count(*) FILTER (WHERE lifecycle_status='inativo') AS archived,
    count(*) FILTER (WHERE lifecycle_status IN ('prospect','ativo')) AS available,
    count(*) FILTER (WHERE document ~ '^([0-9]{11}|[0-9]{3}[.][0-9]{3}[.][0-9]{3}-[0-9]{2})$') AS cpf_format
  FROM public.owner_records
), units AS (
  SELECT p.id, p.owner_id, p.core_property_id, p.status, p.core_owner_id,
    p.core_owner_id IS NOT NULL AND o.core_owner_id=p.core_owner_id AS official_match,
    NOT EXISTS (SELECT FROM public.implementation_owners io WHERE io.implementation_id=p.id
      AND (io.owner_id IS DISTINCT FROM o.id OR io.role IS DISTINCT FROM 'proprietario')) AS consistent
  FROM public.implementation_projects p JOIN public.owner_records o ON p.owner_id=o.id
  WHERE o.lifecycle_status IN ('ativo','prospect')
)
SELECT statement_timestamp() AS checked_at, a.*,
  has_table_privilege('service_role','public.audit_logs','INSERT') AS audit_insert,
  EXISTS(SELECT FROM pg_constraint c JOIN pg_attribute att
    ON att.attrelid=c.conrelid AND att.attname='id' AND att.atttypid='uuid'::regtype
    WHERE c.conrelid='public.audit_logs'::regclass AND c.contype='p' AND c.conkey=ARRAY[att.attnum]) AS audit_pk,
  (SELECT jsonb_agg(jsonb_build_object('op',cmd,'to',roles,'check',with_check,'using',qual))
    FROM pg_policies WHERE schemaname='public' AND tablename='audit_logs') AS audit_rules,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='audit_logs'
    AND column_name IN ('id','event','actor_id','entity_type','entity_id','request_id','created_at','metadata')) AS audit_columns,
  (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass AND NOT tgisinternal AND tgenabled<>'D') AS audit_triggers,
  CASE WHEN integral THEN jsonb_build_object(
    'records',(SELECT to_jsonb(c) FROM coverage c),
    'linked_units',(SELECT count(*) FROM units),
    'with_consistent_parties',(SELECT count(*) FROM units WHERE consistent),
    'operational_identity',(SELECT count(*) FROM units WHERE status='ativo' AND core_property_id IS NOT NULL AND official_match AND consistent),
    'published',(SELECT count(*) FROM public.owner_workspace_links),
    'current',(SELECT count(*) FROM public.owner_workspace_links WHERE revoked_at IS NULL AND expires_at>now()),
    'matched_current',(SELECT count(*) FROM public.owner_workspace_links l JOIN units p ON p.id=l.implementation_id AND p.owner_id=l.owner_id
      WHERE l.revoked_at IS NULL AND l.expires_at>now() AND p.status='ativo' AND p.core_property_id IS NOT NULL AND p.official_match AND p.consistent),
    'prior_access_events',(SELECT count(*) FROM public.audit_logs WHERE entity_type='owner_direct_v1' AND actor_id IS NULL)
  ) END AS summary
FROM access a;
