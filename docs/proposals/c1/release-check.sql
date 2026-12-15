-- C1.3 · pós-instalação, somente catálogo, sem invocar RPC de negócio.
-- catalog_ready verifica só a C1. import_1a_absent é uma observação independente.
-- A presença de uma sobrecarga exige revisão própria. Nunca autoriza a 1A.
-- FALSE impede promoção. TRUE é necessário, mas não comprova a versão dos servidores,
-- o cache PostgREST, o conteúdo dos corpos ou a drenagem das sessões.
WITH expected(signature, anonymous, logged_in, backend) AS (VALUES
  ('public.c1_review_scope()',false,true,true),
  ('public.c1_financial_scope()',false,true,true),
  ('public.c1_payout_export_allowed(jsonb)',false,true,false),
  ('public.c1_external_scope()',false,false,true),
  ('public.c1_begin_upload(text,uuid)',false,false,true),
  ('public.c1_end_upload(uuid)',false,false,true),
  ('public.c1_save_team(uuid,jsonb,boolean)',false,true,false),
  ('public.c1_mark_clean(uuid,uuid,date,numeric)',false,true,false),
  ('public.c1_apply_template(uuid,uuid)',false,true,false),
  ('public.c1_confirm_charge(uuid,uuid,text,integer)',false,false,true),
  ('public.public_stayo_charge(text)',false,false,false),
  ('public.owner_workspace_for_account_v12(uuid)',false,true,false),
  ('public.owner_workspace_resolve_v12(text)',true,true,false),
  ('public.admin_publish_owner_workspace_v12(uuid,text,jsonb)',false,true,false),
  ('public.admin_publish_owner_workspace(uuid,text,jsonb)',false,false,false)
), checked AS (
  SELECT signature, to_regprocedure(signature) IS NOT NULL
    AND has_function_privilege('anon',to_regprocedure(signature),'EXECUTE')=anonymous
    AND has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE')=logged_in
    AND has_function_privilege('service_role',to_regprocedure(signature),'EXECUTE')=backend AS valid
  FROM expected
), required_tables AS (
  SELECT unnest(ARRAY[
    'implementation_projects','implementation_owners','implementation_contract_conditions',
    'owner_records','owner_payout_accounts','owner_workspace_links','owner_portal_invitations',
    'owner_intake_links','proposal_share_links','implementation_field_links','implementation_survey_links',
    'portal_visibility_releases','payout_reservations','payout_reservation_adjustments',
    'property_expenses','payout_transfers','payout_payment_requests','op_tasks','op_task_team',
    'op_task_checklist','op_reservation_preparation','op_expenses','initial_charges',
    'stayo_charges','stayo_charge_payments','owner_tasks','attachments','implementation_inspections',
    'property_history_cases','property_history_events','implementation_timeline_steps','implementation_timeline_updates'
  ]) AS table_name
), guards AS (
  SELECT t.tgrelid
  FROM pg_catalog.pg_trigger t
  JOIN required_tables r ON t.tgrelid=to_regclass('public.'||r.table_name)
  WHERE t.tgfoid=to_regprocedure('c1.write_guard()') AND t.tgenabled IN ('O','A')
    -- Evento e momento exatos. BEFORE I/U/D por linha, AFTER I/U por linha e BEFORE TRUNCATE por instrução.
    AND (t.tgname,t.tgtype) IN (('c1_before_write',31),('c1_after_write',21),('c1_before_truncate',34))
    AND t.tgqual IS NULL AND t.tgattr=''::int2vector
    AND NOT t.tgisinternal
  GROUP BY t.tgrelid HAVING count(*)=3
), required_policies(relation,policy,command,guard) AS (VALUES
  ('public.implementation_projects','c1_project_visibility','r','c1.project_read_allowed(uuid)'),
  ('public.initial_charges','c1_charge_visibility','r','c1.project_read_allowed(uuid)'),
  ('public.owner_tasks','c1_owner_task_visibility','r','c1.project_read_allowed(uuid)'),
  ('public.attachments','c1_attachment_visibility','r','c1.attachment_read_allowed(text)'),
  ('storage.objects','c1_attachment_storage_visibility','r','c1.attachment_read_allowed(text)'),
  ('storage.objects','c1_receipt_read','r','c1.receipt_visible(text,text)'),
  ('storage.objects','c1_storage_insert','a','c1.storage_write_allowed(text,text,boolean)'),
  ('storage.objects','c1_storage_update','w','c1.storage_write_allowed(text,text,boolean)'),
  ('storage.objects','c1_storage_delete','d','c1.storage_write_allowed(text,text,boolean)')
), restrictive AS (
  SELECT p.oid FROM required_policies e
  JOIN pg_catalog.pg_class c ON c.oid=to_regclass(e.relation) AND c.relrowsecurity
  JOIN pg_catalog.pg_policy p ON p.polrelid=c.oid AND p.polname=e.policy AND p.polcmd::text=e.command
  WHERE NOT p.polpermissive AND cardinality(p.polroles)=2
    AND p.polroles @> ARRAY['anon'::regrole::oid,'authenticated'::regrole::oid]
    AND (p.polqual IS NOT NULL)=(e.command<>'a')
    AND (p.polwithcheck IS NOT NULL)=(e.command IN ('a','w'))
    AND EXISTS (SELECT FROM pg_catalog.pg_depend d
      WHERE d.classid='pg_policy'::regclass AND d.objid=p.oid
        AND d.refclassid='pg_proc'::regclass AND d.refobjid=to_regprocedure(e.guard))
), results AS (
  SELECT coalesce(array_agg(signature ORDER BY signature) FILTER (WHERE valid IS NOT TRUE),'{}') AS invalid_rpcs,
    (SELECT count(*)::int FROM guards) AS guarded_tables,
    (SELECT count(*)::int FROM restrictive) AS restrictive_policies,
    NOT EXISTS(SELECT FROM pg_catalog.pg_proc f
      WHERE f.pronamespace='public'::regnamespace AND f.proname='import_owner_v1') AS import_1a_absent,
    EXISTS(SELECT FROM pg_catalog.pg_proc f
      WHERE f.oid=to_regprocedure('c1.resuspend(text,jsonb)')
        AND NOT has_function_privilege('authenticated',f.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',f.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',f.oid,'EXECUTE')) AS private_resuspend
  FROM checked
)
SELECT *, cardinality(invalid_rpcs)=0 AND guarded_tables=32
  AND restrictive_policies=9 AND private_resuspend AS catalog_ready
FROM results;
