-- C1.3 · Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2 · ANTES da instalação.
-- Somente SELECTs. Conferir o projeto no painel. Executar um bloco por vez.
-- Sem retorno de corpos, configuração livre, comandos, consultas de sessões ou linhas de negócio.

-- C13.1 · Contexto, visibilidade e colisões. Esquema c1 e novas RPCs devem estar ausentes.
SELECT statement_timestamp() AS observed_at, current_setting('server_version_num') AS pg_version,
  pg_is_in_recovery() AS replica, current_setting('transaction_read_only') AS read_only,
  (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','USAGE')
    FROM pg_roles WHERE rolname=current_user) AS full_stats,
  (SELECT jsonb_object_agg(rolname,jsonb_build_array(rolsuper,rolbypassrls))
    FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')) AS super_bypass,
  has_database_privilege(current_database(),'CREATE') AS reader_can_create_schema,
  has_schema_privilege('public','CREATE') AS reader_can_create_public,
  to_regnamespace('c1') IS NOT NULL AS c1_exists,
  ARRAY(SELECT p.oid::regprocedure::text FROM pg_proc p
    WHERE p.pronamespace='public'::regnamespace AND (left(p.proname,3)='c1_' OR p.proname IN
    ('owner_workspace_resolve_v12','owner_workspace_for_account_v12','admin_publish_owner_workspace_v12'))
    ORDER BY 1) AS rpc_collisions,
  to_regprocedure('auth.uid()') IS NOT NULL AS auth_uid,
  (SELECT encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('auth.uid()')),'UTF8')),'hex')) AS uid_sha,
  to_regclass('cron.job') IS NOT NULL AS has_cron,
  to_regclass('cron.job_run_details') IS NOT NULL AS has_cron_log,
  to_regclass('net.http_request_queue') IS NOT NULL AS has_pg_net_queue,
  (SELECT count(*) FROM pg_event_trigger WHERE evtenabled<>'D') AS enabled_event_triggers,
  (SELECT count(*) FROM pg_default_acl WHERE defaclnamespace IN (0,'public'::regnamespace)
    AND defaclobjtype='f') AS function_acl_overrides;

-- C13.2 · Seis substituições, publicação anterior e autorização. SHA-256 de prosrc da referência
-- local. Comparar também definição, ACL e ownership. MD5 somente para o histórico C1.1.
WITH expected(signature, body_sha) AS (VALUES
 ('public.owner_can_access_implementation(uuid)','2dab1c9228fb5c8f9361d6de6bc49d880ede2463f3211ec6fd3d523f97f60803'),
 ('public.owner_workspace_resolve(text)','0181be2e6502db485a7a1af852c55eaae0bd325213493ae2f48824e4c4926c8e'),
 ('public.owner_workspace_for_account(uuid)','fb06b944a046ac30e59a8d9f7434080b555f5bcceb40aee20da16b7037371580'),
 ('public.owner_workspace_guest_document(text,uuid)','d95f3c9c6b0a4106ebf8c7b52b25292b3b1e3813bc240848f943e107422b5cec'),
 ('public.public_stayo_charge(text)','b59ea87825258a00c2e9fd60ae9f084d05c649b435ca50647a3c0083aa2b8dba'),
 ('public.admin_payout_context(uuid,text)','923e9ac583e5c92509b5fdf85207ac971b7f4501197eabbad52211222dd6c027'),
 ('public.admin_publish_owner_workspace(uuid,text,jsonb)','f9dc83f52b718024b3e5b2bb21a3c91ef2a3265e98d2acf483c6f0053fb70798'),
 ('public.has_admin_role(public.admin_role[])','6f7c67761cb734c8dc74e547ec4483386d5da330f6e554a664440d02c030d560')
)
SELECT e.signature, p.oid IS NOT NULL AS present, p.prorettype::regtype AS returns,
  pg_get_function_identity_arguments(p.oid) AS arguments, pg_get_userbyid(p.proowner) AS owner_role,
  pg_has_role(p.proowner,'USAGE') AS reader_has_owner_rights,
  p.prosecdef, p.proconfig=ARRAY['search_path=public'] AS legacy_path,
  encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS actual_sha,
  encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=e.body_sha AS body_matches,
  encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') AS definition_sha,
  md5(pg_get_functiondef(p.oid)) AS historical_definition_md5,
  (SELECT count(*) FROM pg_proc o WHERE o.pronamespace='public'::regnamespace
    AND o.proname=split_part(split_part(e.signature,'.',2),'(',1)) AS overloads_including_target,
  (SELECT jsonb_object_agg(r.rolname,has_function_privilege(r.oid,p.oid,'EXECUTE'))
    FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')) AS effective_execute,
  (SELECT array_agg(CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END
    ORDER BY a.grantee) FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) AS execute_grants,
  (SELECT count(*) FROM pg_depend d WHERE d.refclassid='pg_proc'::regclass AND d.refobjid=p.oid) AS direct_dependents,
  (SELECT count(*) FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid) AS direct_dependencies
FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature) ORDER BY 1;

-- C13.3 · Inventário. 32 alvos de gatilhos, Storage e seis auxiliares (inclusive perfis).
-- As permissões efetivas de tabela na ordem SELECT, INSERT, UPDATE, DELETE, TRUNCATE.
WITH expected(kind,ns,rel) AS (
  SELECT 'guard','public',unnest(ARRAY[
    'implementation_projects','implementation_owners','implementation_contract_conditions',
    'owner_records','owner_payout_accounts','owner_workspace_links','owner_portal_invitations',
    'owner_intake_links','proposal_share_links','implementation_field_links','implementation_survey_links',
    'portal_visibility_releases','payout_reservations','payout_reservation_adjustments',
    'property_expenses','payout_transfers','payout_payment_requests','op_tasks','op_task_team',
    'op_task_checklist','op_reservation_preparation','op_expenses','initial_charges',
    'stayo_charges','stayo_charge_payments','owner_tasks','attachments','implementation_inspections',
    'property_history_cases','property_history_events','implementation_timeline_steps','implementation_timeline_updates'
  ])
  UNION ALL SELECT 'storage','storage','objects'
  UNION ALL SELECT 'aux','public',unnest(ARRAY['owner_portal_accounts','owner_onboarding_profiles',
    'op_staff','op_checklist_template_items','op_checklist_templates','admin_profiles'])
), targets AS (
  SELECT e.*, n.oid AS schema_id, c.oid, c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity
  FROM expected e LEFT JOIN pg_namespace n ON n.nspname=e.ns
  LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=e.rel AND c.relkind IN ('r','p')
)
SELECT x.kind,x.ns,x.rel,x.oid IS NOT NULL AS present,x.relkind,pg_get_userbyid(x.relowner) AS owner_role,
  has_schema_privilege(x.schema_id,'USAGE') AND has_table_privilege(x.oid,'SELECT')
    AND NOT row_security_active(x.oid) AS full_reader,
  pg_has_role(x.relowner,'USAGE') AS reader_has_owner_rights,
  has_table_privilege(x.oid,'TRIGGER') AS reader_can_trigger,
  x.relrowsecurity AS rls, x.relforcerowsecurity AS force_rls,
  (SELECT jsonb_object_agg(r.rolname,jsonb_build_array(has_table_privilege(r.oid,x.oid,'SELECT'),
    has_table_privilege(r.oid,x.oid,'INSERT'),has_table_privilege(r.oid,x.oid,'UPDATE'),
    has_table_privilege(r.oid,x.oid,'DELETE'),has_table_privilege(r.oid,x.oid,'TRUNCATE')))
    FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')) AS grants_by_role,
  encode(sha256(convert_to(coalesce(x.relacl,acldefault('r',x.relowner))::text,'UTF8')),'hex') AS acl_sha,
  (SELECT encode(sha256(convert_to(string_agg(row(a.attname,format_type(a.atttypid,a.atttypmod),
     a.attnotnull,a.attidentity,a.attgenerated,a.attacl,pg_get_expr(d.adbin,d.adrelid))::text,
     E'\n' ORDER BY a.attnum),'UTF8')),'hex') FROM pg_attribute a
     LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
     WHERE a.attrelid=x.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns_sha,
  (SELECT jsonb_object_agg(p.polname,jsonb_build_array(p.polcmd,p.polpermissive,
    ARRAY(SELECT CASE WHEN u=0 THEN 'PUBLIC' ELSE pg_get_userbyid(u)::text END FROM unnest(p.polroles) u ORDER BY 1),
    encode(sha256(convert_to(row(pg_get_expr(p.polqual,p.polrelid),
      pg_get_expr(p.polwithcheck,p.polrelid))::text,'UTF8')),'hex')))
    FROM pg_policy p WHERE p.polrelid=x.oid) AS policies,
  (SELECT jsonb_object_agg(i.indexrelid::regclass::text,jsonb_build_array(i.indisunique,i.indisvalid,
    i.indisready,i.indpred IS NOT NULL,encode(sha256(convert_to(pg_get_indexdef(i.indexrelid),'UTF8')),'hex')))
    FROM pg_index i WHERE i.indrelid=x.oid) AS indexes,
  (SELECT jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,c.conname,c.contype,
    nullif(c.confrelid,0)::regclass::text,c.confupdtype,c.confdeltype,c.convalidated,c.condeferrable,
    c.condeferred,encode(sha256(convert_to(pg_get_constraintdef(c.oid),'UTF8')),'hex'))
    ORDER BY c.conrelid::regclass::text,c.conname)
    FROM pg_constraint c WHERE c.conrelid=x.oid OR c.confrelid=x.oid) AS constraints_both_ways,
  (SELECT jsonb_object_agg(t.tgname,jsonb_build_array(t.tgenabled,t.tgtype,f.oid::regprocedure::text,
    f.prosecdef,pg_get_userbyid(f.proowner),encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex'),
    encode(sha256(convert_to(pg_get_functiondef(f.oid),'UTF8')),'hex')))
    FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid WHERE t.tgrelid=x.oid AND NOT t.tgisinternal) AS triggers,
  (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=x.oid AND t.tgisinternal
    AND t.tgenabled NOT IN ('A','O')) AS abnormal_internal_triggers,
  (SELECT array_agg(DISTINCT v.ev_class::regclass::text ORDER BY v.ev_class::regclass::text)
    FROM pg_depend d JOIN pg_rewrite v ON d.classid='pg_rewrite'::regclass AND v.oid=d.objid
    WHERE d.refclassid='pg_class'::regclass AND d.refobjid=x.oid) AS dependent_views,
  (SELECT count(*) FROM pg_depend d WHERE d.refclassid='pg_class'::regclass AND d.refobjid=x.oid) AS direct_dependents
FROM targets x ORDER BY x.kind,x.ns,x.rel;

-- C13.4 · Drenagem SQL. Apenas contagens. Sem PID, nomes de clientes, textos ou parâmetros.
WITH sessions AS (
  SELECT xact_start,state FROM pg_stat_activity
  WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'
), locks AS (
  SELECT l.pid,l.mode,l.granted FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND n.nspname IN ('public','storage','c1') AND l.pid IS DISTINCT FROM pg_backend_pid()
)
SELECT statement_timestamp() AS observed_at, count(*) FILTER(WHERE state IS NULL) AS opaque_sessions,
  count(*) FILTER(WHERE xact_start IS NOT NULL) AS transactions,
  min(xact_start) AS oldest_transaction,
  count(*) FILTER(WHERE state='active') AS active_clients,
  count(*) FILTER(WHERE state LIKE 'idle in transaction%') AS idle_transactions,
  (SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database()) AS prepared_transactions,
  (SELECT count(DISTINCT pid) FROM locks WHERE granted AND mode NOT IN ('AccessShareLock','RowShareLock')) AS possible_writers,
  (SELECT count(*) FROM locks WHERE NOT granted) AS lock_waits
FROM sessions;

-- C13.5 · Somente com cron.job e cron.job_run_details presentes e legíveis. Nenhum comando retornado.
WITH matches AS (
  SELECT j.jobid,j.active,j.schedule,j.command ILIKE '%/jobs/sync-reservations%' AS path_mentioned
  FROM cron.job j WHERE j.jobname='sync-upcoming-reservations' OR j.command ILIKE '%/jobs/sync-reservations%'
)
SELECT statement_timestamp() AS observed_at,
  NOT row_security_active('cron.job'::regclass) AND NOT row_security_active('cron.job_run_details'::regclass) AS full_cron_reader,
  (SELECT count(*) FROM matches) AS candidates, j.jobid,j.active,j.schedule,j.path_mentioned,
  count(d.jobid) AS runs_7d, count(*) FILTER(WHERE d.status='succeeded') AS sql_ok_7d,
  count(*) FILTER(WHERE d.status='failed') AS sql_failed_7d,
  count(*) FILTER(WHERE d.jobid IS NOT NULL AND d.end_time IS NULL) AS unfinished_7d,
  max(d.start_time) AS last_start, max(d.end_time) AS last_finish
FROM (SELECT 1) anchor LEFT JOIN matches j ON true
LEFT JOIN cron.job_run_details d ON d.jobid=j.jobid AND d.start_time>=statement_timestamp()-interval '7 days'
GROUP BY j.jobid,j.active,j.schedule,j.path_mentioned ORDER BY j.jobid;

-- C13.6 · Somente com fila pg_net legível. A saída da fila não comprova entrega nem sucesso HTTP.
SELECT statement_timestamp() AS observed_at, NOT row_security_active('net.http_request_queue'::regclass) AS full_queue_reader,
  count(*) FILTER(WHERE url ILIKE '%/jobs/sync-reservations%') AS queued_sync_candidates
FROM net.http_request_queue;
