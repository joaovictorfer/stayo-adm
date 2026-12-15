-- Apenas leitura. Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Usar um leitor com visibilidade integral. Não aceitar contagem parcial por RLS.
-- 1. Identidades esperadas, inclusive sentinelas. Preserva ausências e vínculos excedentes.
WITH expected(code, local_id, reported_core) AS (VALUES
  ('IMP-00023','aa6bcfe3-daff-48a8-b5da-7968fcb68e50'::uuid,'828b38a7-9250-48f5-9633-6f11b4183015'::uuid),
  ('IMP-00015','e5c7fbb5-fc64-447a-b2af-01817517c57b','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'),
  ('IMP-00024',NULL,NULL),('IMP-00007',NULL,NULL)
), scope AS (
  SELECT p.*,p.xmin::text AS row_version, (p.id IN (SELECT local_id FROM expected WHERE local_id IS NOT NULL)
    OR p.core_property_id IN (SELECT reported_core FROM expected WHERE reported_core IS NOT NULL)) IS TRUE AS blocked,
    (p.operational_status='operacao' AND p.core_property_id IS NOT NULL) IS TRUE AS candidate
  FROM public.implementation_projects p
)
SELECT now() AS observed_at,coalesce(e.code,s.code) AS code,s.id,s.core_property_id,s.status,s.operational_status,
  s.row_version,extract(epoch FROM s.updated_at)*1000000 AS updated_us,
  CASE WHEN s.id IS NULL OR e.code IS NULL THEN false
       WHEN e.code='IMP-00007' THEN NULL
       ELSE (e.local_id IS NULL OR e.local_id=s.id) AND e.reported_core IS NOT DISTINCT FROM s.core_property_id
  END AS matches_report,s.blocked,s.candidate,
  (SELECT count(*) FROM scope WHERE core_property_id IS NOT NULL) AS linked,
  (SELECT count(*) FROM scope WHERE blocked) AS identified,
  (SELECT count(*) FROM scope WHERE candidate) AS eligible,
  (SELECT count(*) FROM scope WHERE candidate AND NOT blocked) AS remaining
FROM expected e FULL JOIN scope s USING(code) WHERE e.code IS NOT NULL OR s.blocked ORDER BY 2;

-- 2. Sem limite de competência e sem multiplicação por joins entre dependências.
WITH pilot AS (
  SELECT id,code,owner_id FROM public.implementation_projects
  WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
), items AS (
  SELECT r.implementation_id AS id,to_char(r.checkin_date,'YYYY-MM') AS period,
    CASE WHEN r.central_reservation_id IS NULL THEN 'reserva local' ELSE 'reserva Central' END AS kind
    FROM public.payout_reservations r
  UNION ALL SELECT r.implementation_id,to_char(r.checkin_date,'YYYY-MM'),'ajuste'
    FROM public.payout_reservation_adjustments a JOIN public.payout_reservations r ON r.id=a.reservation_id
  UNION ALL SELECT t.implementation_id,to_char(t.due_date,'YYYY-MM'),'limpeza '||t.status::text
    FROM public.op_tasks t WHERE t.kind='limpeza'
  UNION ALL SELECT t.implementation_id,to_char(t.due_date,'YYYY-MM'),'equipe'
    FROM public.op_task_team a JOIN public.op_tasks t ON t.id=a.task_id WHERE t.kind='limpeza'
  UNION ALL SELECT t.implementation_id,to_char(t.due_date,'YYYY-MM'),'checklist'
    FROM public.op_task_checklist k JOIN public.op_tasks t ON t.id=k.task_id WHERE t.kind='limpeza'
  UNION ALL SELECT e.implementation_id,to_char(e.occurred_on,'YYYY-MM'),
    CASE WHEN e.charged_to_owner THEN 'despesa proprietário' ELSE 'despesa interna' END FROM public.property_expenses e
  UNION ALL SELECT implementation_id,left(competence::text,7),'baixa registrada' FROM public.payout_transfers
  UNION ALL SELECT implementation_id,left(competence::text,7),
    CASE WHEN receipt_path IS NULL THEN 'solicitação sem arquivo' ELSE 'solicitação com referência de arquivo' END
    FROM public.payout_payment_requests
)
SELECT p.code,i.period,i.kind,count(i.id) AS n FROM pilot p LEFT JOIN items i USING(id)
GROUP BY 1,2,3 ORDER BY 1,2,3;

-- 3. Exposição potencial e antecedentes. Contagem de conta não prova acesso.
WITH pilot AS (
  SELECT id,code,owner_id FROM public.implementation_projects WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
), legacy_links AS (
  SELECT implementation_id,expires_at,revoked_at FROM public.owner_portal_invitations
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.owner_intake_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.proposal_share_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.implementation_field_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.implementation_survey_links
)
SELECT p.code,
 (SELECT count(*) FROM public.owner_portal_accounts a WHERE a.owner_id=p.owner_id OR EXISTS
    (SELECT FROM public.implementation_owners m WHERE m.implementation_id=p.id AND m.owner_id=a.owner_id)) AS accounts,
 (SELECT count(*) FROM public.owner_portal_invitations WHERE implementation_id=p.id) AS invitations,
 (SELECT count(*) FROM legacy_links WHERE implementation_id=p.id AND revoked_at IS NULL AND
    (expires_at IS NULL OR expires_at>=now())) AS legacy_unexpired,
 (SELECT count(*) FROM public.owner_workspace_links WHERE implementation_id=p.id) AS publications,
 (SELECT count(*) FROM public.owner_workspace_links WHERE implementation_id=p.id AND revoked_at IS NULL
    AND expires_at>now()) AS current_links
FROM pilot p ORDER BY 1;

-- 4. Identidade de código e permissões das rotinas que seriam substituídas.
SELECT p.oid::regprocedure AS routine,pg_get_userbyid(p.proowner) AS owner_role,p.prosecdef,
  p.proconfig,md5(p.prosrc) AS body_fingerprint,md5(pg_get_functiondef(p.oid)) AS definition_fingerprint,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND p.proname IN ('owner_can_access_implementation','owner_workspace_resolve','owner_workspace_for_account',
 'owner_workspace_guest_document','public_stayo_charge','admin_payout_context','has_admin_role') ORDER BY 1;

-- 5. Inventário para cotejo antes da instalação e depois de uma restauração.
-- As assinaturas abaixo servem para comparação. Guardar as definições integrais
-- separadamente sob acesso restrito do operador, inclusive grants e dependências.
WITH expected AS (
  SELECT 'public' AS ns, unnest(ARRAY[
    'implementation_projects','implementation_owners','implementation_contract_conditions',
    'owner_records','owner_payout_accounts','owner_workspace_links','owner_portal_invitations',
    'owner_intake_links','proposal_share_links','implementation_field_links','implementation_survey_links',
    'portal_visibility_releases','payout_reservations','payout_reservation_adjustments',
    'property_expenses','payout_transfers','payout_payment_requests','op_tasks','op_task_team',
    'op_task_checklist','op_reservation_preparation','op_expenses','initial_charges',
    'stayo_charges','stayo_charge_payments','owner_tasks','attachments','implementation_inspections',
    'property_history_cases','property_history_events','implementation_timeline_steps','implementation_timeline_updates'
  ]) AS rel
  UNION ALL SELECT 'storage','objects'
), targets AS (
  SELECT e.ns,e.rel,r.oid,r.relowner,r.relacl,r.relrowsecurity,r.relforcerowsecurity
  FROM expected e LEFT JOIN pg_namespace n ON n.nspname=e.ns
   LEFT JOIN pg_class r ON r.relnamespace=n.oid AND r.relname=e.rel AND r.relkind IN ('r','p')
)
SELECT x.ns,x.rel,x.oid IS NOT NULL AS present,x.relrowsecurity,x.relforcerowsecurity,
  pg_get_userbyid(x.relowner) AS owner_role,md5(x.relacl::text) AS grants_digest,
  (SELECT md5(string_agg(t.tgenabled::text||pg_get_triggerdef(t.oid),E'\n' ORDER BY t.tgname))
    FROM pg_trigger t WHERE t.tgrelid=x.oid AND NOT t.tgisinternal) AS triggers_digest,
  (SELECT md5(string_agg(row(p.polname,p.polcmd,p.polpermissive,p.polroles,
     pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))::text,E'\n' ORDER BY p.polname))
    FROM pg_policy p WHERE p.polrelid=x.oid) AS policies_digest,
  (SELECT md5(string_agg(row(c.conname,c.convalidated,pg_get_constraintdef(c.oid))::text,E'\n' ORDER BY c.conname))
    FROM pg_constraint c WHERE c.conrelid=x.oid) AS constraints_digest
FROM targets x ORDER BY x.ns,x.rel;
