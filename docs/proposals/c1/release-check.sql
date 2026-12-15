-- C1.2 · somente catálogo, sem invocar RPC de negócio. Validar em sessão administrativa.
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
  ('public.import_owner_v1(uuid,uuid,uuid,timestamptz,uuid,uuid,uuid,uuid,text,text,text,boolean)',false,false,true),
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
), guards AS (
  SELECT t.tgrelid
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_proc f ON f.oid=t.tgfoid
  JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
  WHERE n.nspname='c1' AND f.proname='write_guard' AND t.tgenabled IN ('O','A')
    AND t.tgname IN ('c1_before_write','c1_after_write','c1_before_truncate')
    AND NOT t.tgisinternal
  GROUP BY t.tgrelid HAVING count(*)=3
), results AS (
  SELECT coalesce(array_agg(signature ORDER BY signature) FILTER (WHERE valid IS NOT TRUE),'{}') AS invalid_rpcs,
    (SELECT count(*)::int FROM guards) AS guarded_tables,
    EXISTS(SELECT FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
      WHERE n.nspname='c1' AND f.proname='resuspend' AND f.pronargs=2
        AND NOT has_function_privilege('authenticated',f.oid,'EXECUTE')
        AND NOT has_function_privilege('anon',f.oid,'EXECUTE')
        AND NOT has_function_privilege('service_role',f.oid,'EXECUTE')) AS private_resuspend
  FROM checked
)
SELECT *, cardinality(invalid_rpcs)=0 AND guarded_tables=32 AND private_resuspend AS catalog_ready
FROM results;
