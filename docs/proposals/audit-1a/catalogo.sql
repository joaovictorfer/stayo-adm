-- Executar separadamente nos dois projetos, após confirmar o destino externo.
-- Conferir a lista de relações esperadas ANTES das contagens. Não exibe corpos,
-- argumentos de triggers, definições de views, comandos de jobs ou conteúdo de linhas.
-- A presença no catálogo não garante a visibilidade da conexão efetiva da aplicação.
SELECT now() AS observed_at,current_user,current_setting('server_version') AS pg_version,
       current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security,
       r.rolsuper,r.rolbypassrls
FROM pg_catalog.pg_roles r WHERE r.rolname=current_user;

WITH expected(scope,items) AS (VALUES
 ('admin',ARRAY['implementation_projects','admin_condominiums','implementation_owners',
   'implementation_field_sources','implementation_contract_conditions','audit_logs','owner_records',
   'owner_portal_accounts','owner_portal_invitations','owner_workspace_links','owner_payout_accounts',
   'property_expenses','payout_reservations','payout_reservation_adjustments','payout_transfers',
   'payout_payment_requests','op_tasks','op_expenses','op_task_team','op_task_checklist','op_reservation_preparation']),
 ('core',ARRAY['properties','reservations','owner_properties','owners','property_payout_settings'])
), wanted AS (SELECT scope,unnest(items) AS relation FROM expected)
SELECT w.scope,w.relation,c.oid IS NOT NULL AS visible,c.relkind,
       has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
       c.relrowsecurity,c.relforcerowsecurity,
       CASE WHEN c.relkind IN ('r','p') THEN row_security_active(c.oid) END AS reader_filtered,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') AS auth_read,
       has_table_privilege('authenticated',c.oid,'TRUNCATE') AS auth_truncate
FROM wanted w LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('public.'||w.relation)
ORDER BY 1,2;

SELECT table_name,column_name,udt_name,is_nullable
FROM information_schema.columns WHERE table_schema='public'
AND table_name ~ '^(implementation_|admin_condominiums$|admin_profiles$|audit_logs$|owner_|portal_|proposal|op_|payout_|propert|reservations$)'
ORDER BY table_name,ordinal_position;

-- Inclui FKs de outras tabelas que apontem para o universo auditado, além dos checks e unicidades.
SELECT k.conrelid::regclass AS dependent,k.conname,k.contype,k.convalidated,k.condeferrable,k.condeferred,
       k.conkey,nullif(k.confrelid,0)::regclass AS referenced,k.confkey,k.confupdtype,k.confdeltype,
       encode(sha256(convert_to(pg_get_constraintdef(k.oid),'UTF8')),'hex') AS definition_hash
FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid=k.conrelid
LEFT JOIN pg_catalog.pg_class b ON b.oid=k.confrelid
WHERE (c.relnamespace='public'::regnamespace AND c.relname ~ '^(implementation_|owner_|op_|payout_|propert|reservations$)')
   OR (b.relnamespace='public'::regnamespace AND b.relname ~ '^(implementation_|owner_|op_|payout_|propert|reservations$)')
ORDER BY 1,2;

SELECT i.indrelid::regclass AS relation,i.indexrelid::regclass AS index_name,i.indkey,i.indnkeyatts,
       i.indisunique,i.indimmediate,i.indisready,i.indisvalid,i.indpred IS NOT NULL AS partial_index,
       encode(sha256(convert_to(pg_get_indexdef(i.indexrelid),'UTF8')),'hex') AS definition_hash
FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid
WHERE c.relnamespace='public'::regnamespace AND c.relname ~ '^(implementation_|owner_|op_|payout_|propert|reservations$)'
ORDER BY 1,2;

SELECT t.tgrelid::regclass AS relation,t.tgname,t.tgenabled,t.tgtype,t.tgattr,t.tgfoid::regprocedure AS routine,
       p.prosecdef,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS body_hash,
       p.prosrc ILIKE '%core_property_id%' AS mentions_key,
       p.prosrc ~* '(http|webhook|net[.]|notify)' AS review_outbound
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace
  AND c.relname ~ '^(implementation_|owner_|op_|payout_|propert|reservations$|audit_logs$)'
ORDER BY 1,2;

-- Qualificadores resumidos para triagem. Nenhuma menção de texto certifica acesso.
SELECT tablename,policyname,permissive,roles,cmd,
       concat_ws(' ',qual,with_check) ILIKE '%owner_can_access_implementation%' AS mentions_ownership,
       concat_ws(' ',qual,with_check) ILIKE '%auth.uid%' AS mentions_user,
       concat_ws(' ',qual,with_check) ILIKE '%has_admin_role%' AS mentions_admin,
       concat_ws(' ',qual,with_check) ILIKE '%operations%' AS mentions_operations,
       encode(sha256(convert_to(jsonb_build_array(qual,with_check)::text,'UTF8')),'hex') AS policy_hash
FROM pg_catalog.pg_policies WHERE schemaname='public'
AND tablename ~ '^(implementation_|owner_|portal_|proposal|op_|payout_|propert|reservations$|audit_logs$)'
ORDER BY 1,2;

SELECT table_name,grantee,array_agg(privilege_type ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema='public' AND grantee IN ('PUBLIC','anon','authenticated','service_role')
AND table_name ~ '^(implementation_|owner_|portal_|proposal|op_|payout_|propert|reservations$|audit_logs$)'
GROUP BY 1,2 ORDER BY 1,2;

-- Inclui views indiretas e materializadas. Ler como trilhas de revisão, não chamar a view.
WITH RECURSIVE refs(oid) AS (
 SELECT c.oid FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
   AND c.relkind IN ('r','p') AND c.relname ~ '^(implementation_|owner_|portal_|proposal|op_|payout_|propert|reservations$)'
 UNION
 SELECT rw.ev_class FROM refs f JOIN pg_catalog.pg_depend d ON d.refobjid=f.oid
   AND d.refclassid='pg_class'::regclass AND d.classid='pg_rewrite'::regclass
 JOIN pg_catalog.pg_rewrite rw ON rw.oid=d.objid AND rw.rulename='_RETURN'
)
SELECT c.oid::regclass AS relation,c.relkind,
       coalesce(c.reloptions @> ARRAY['security_invoker=true'],false) AS explicit_invoker_true,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') AS auth_read,
       encode(sha256(convert_to(pg_get_viewdef(c.oid),'UTF8')),'hex') AS definition_hash
FROM refs f JOIN pg_catalog.pg_class c ON c.oid=f.oid WHERE c.relkind IN ('v','m') ORDER BY 1;

SELECT p.oid::regprocedure AS signature,p.prosecdef,p.provolatile,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_exec,
       EXISTS (SELECT 1 FROM unnest(p.proconfig) AS v WHERE v LIKE 'search_path=%') AS explicit_path,
       encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS body_hash
FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind='f'
AND (p.proname ~ '(owner|portal|proposal|payout|admin_role|property_link|reservation|implementation)'
  OR p.prosrc ~* '(core_property_id|owner_properties|owner_workspace_links|payout_reservations|owner_portal_accounts)')
ORDER BY 1;
