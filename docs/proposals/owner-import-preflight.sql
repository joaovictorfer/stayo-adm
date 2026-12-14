-- Somente leitura. Confirmar antes o projeto Stayo Adm e visibilidade integral das tabelas.
-- Nenhuma consulta lista UUIDs de titulares, contatos, documentos ou tokens.
BEGIN READ ONLY;

SELECT current_user, current_setting('server_version') AS postgres_version;
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
       row_security_active(c.oid) AS rls_for_reader,
       has_table_privilege(c.oid, 'SELECT') AS can_read
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('admin_profiles','owner_records','implementation_projects',
                    'implementation_owners','owner_portal_accounts','owner_portal_invitations')
ORDER BY 1;

SELECT table_name, column_name, udt_name, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('admin_profiles','owner_records','implementation_projects',
                     'implementation_owners','owner_portal_accounts','owner_portal_invitations')
ORDER BY table_name, ordinal_position;

SELECT i.indrelid::regclass AS table_name, i.indisunique, i.indisvalid, i.indisready,
       pg_get_indexdef(i.indexrelid) AS definition
FROM pg_index i WHERE i.indrelid IN ('public.owner_records'::regclass,
                                     'public.implementation_projects'::regclass);
SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid IN ('public.owner_records'::regclass,
  'public.implementation_projects'::regclass, 'public.implementation_owners'::regclass,
  'public.owner_portal_accounts'::regclass, 'public.owner_portal_invitations'::regclass);
SELECT tgrelid::regclass, tgname, tgenabled, tgfoid::regprocedure
FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN
  ('public.owner_records'::regclass, 'public.implementation_projects'::regclass);

SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname = 'public' AND tablename IN
  ('admin_profiles','owner_records','implementation_projects','implementation_owners',
   'owner_portal_accounts','owner_portal_invitations');
SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges WHERE table_schema = 'public' AND table_name IN
  ('admin_profiles','owner_records','implementation_projects','implementation_owners',
   'owner_portal_accounts','owner_portal_invitations')
  AND grantee IN ('anon','authenticated','service_role','PUBLIC')
ORDER BY 1,2,3;
SELECT p.oid::regprocedure AS signature, p.prosecdef, p.proacl,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_exec,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS server_exec,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('has_admin_role','current_admin_role','import_owner_v1');

-- Desconsiderar contagens se houver recorte por RLS ou privilégios insuficientes.
WITH groups_by_core AS (
  SELECT count(*) AS n FROM public.owner_records
  WHERE core_owner_id IS NOT NULL GROUP BY core_owner_id
)
SELECT count(*) FILTER (WHERE n > 1) AS duplicated_keys,
       coalesce(sum(n - 1) FILTER (WHERE n > 1),0) AS excess_records,
       (SELECT count(*) FROM public.owner_records WHERE core_owner_id IS NULL) AS without_core
FROM groups_by_core;

SELECT status, count(*) AS linked_properties,
       count(*) FILTER (WHERE owner_id IS NULL) AS missing_local,
       count(*) FILTER (WHERE core_owner_id IS NULL) AS missing_core,
       count(*) FILTER (WHERE owner_id IS NOT NULL AND core_owner_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.owner_records r
                         WHERE r.id = p.owner_id AND r.core_owner_id = p.core_owner_id)) AS conflicts
FROM public.implementation_projects p
WHERE core_property_id IS NOT NULL GROUP BY status ORDER BY status;

SELECT count(*) AS repeated_property_keys FROM (
  SELECT 1 FROM public.implementation_projects WHERE core_property_id IS NOT NULL
  GROUP BY core_property_id HAVING count(*) > 1
) repeated;
COMMIT;
