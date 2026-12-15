-- Apenas leitura. Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Usar um leitor com visibilidade integral. Não aceitar contagem parcial por RLS.
-- 1. Identidades esperadas, inclusive sentinelas. Preserva ausências e vínculos excedentes.
WITH expected(code, local_id, reported_core) AS (VALUES
  ('IMP-00023','aa6bcfe3-daff-48a8-b5da-7968fcb68e50'::uuid,'828b38a7-9250-48f5-9633-6f11b4183015'::uuid),
  ('IMP-00015','e5c7fbb5-fc64-447a-b2af-01817517c57b','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'),
  ('IMP-00024',NULL,NULL),('IMP-00007',NULL,NULL)
), scope AS (
  SELECT p.*, (p.id IN (SELECT local_id FROM expected WHERE local_id IS NOT NULL)
    OR p.core_property_id IN (SELECT reported_core FROM expected WHERE reported_core IS NOT NULL)) IS TRUE AS blocked,
    (p.operational_status='operacao' AND p.core_property_id IS NOT NULL) IS TRUE AS candidate
  FROM public.implementation_projects p
)
SELECT now() AS observed_at,coalesce(e.code,s.code) AS code,s.id,s.core_property_id,s.operational_status,
  CASE WHEN s.id IS NULL OR e.code IS NULL THEN false
       WHEN e.code='IMP-00007' THEN NULL
       ELSE (e.local_id IS NULL OR e.local_id=s.id) AND e.reported_core IS NOT DISTINCT FROM s.core_property_id
  END AS matches_report,s.blocked,s.candidate,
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
  p.proconfig,md5(pg_get_functiondef(p.oid)) AS definition_fingerprint,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND p.proname IN ('owner_can_access_implementation','owner_workspace_resolve','owner_workspace_for_account',
 'owner_workspace_guest_document','public_stayo_charge','has_admin_role') ORDER BY 1;
