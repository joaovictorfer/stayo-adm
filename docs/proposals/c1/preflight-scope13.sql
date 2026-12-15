-- C1.3 · Pré-instalação. Somente SELECT no Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Exigir identidade do projeto na plataforma. Rodar S0 primeiro. Ler escopo13.md.
-- S0. O leitor precisa de SELECT e visão integral das tabelas. Só aceitar visible_all=true.
WITH needed(rel) AS (
  SELECT 'public.'||rel FROM unnest(ARRAY[
    'implementation_projects','implementation_owners','owner_records','owner_portal_accounts',
    'owner_workspace_links','owner_portal_invitations','owner_intake_links','proposal_share_links',
    'implementation_field_links','implementation_survey_links','owner_tasks','attachments',
    'implementation_timeline_steps','implementation_timeline_updates','implementation_inspections',
    'property_history_cases','property_history_events','payout_reservations','payout_reservation_adjustments',
    'op_tasks','op_task_team','op_task_checklist','op_reservation_preparation','op_expenses',
    'payout_transfers','payout_payment_requests','property_expenses']) rel
  UNION ALL SELECT 'storage.objects'
), checks AS (
  SELECT n.rel,(c.relkind IN ('r','p') AND has_schema_privilege(c.relnamespace,'USAGE')
    AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) IS TRUE AS visible
  FROM needed n LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass(n.rel)
)
SELECT statement_timestamp() AS observed_at,current_setting('server_version') AS pg_version,
  current_setting('transaction_read_only') AS transaction_read_only,
  (SELECT rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user) AS can_bypass,
  count(*) AS expected_tables,bool_and(visible) AS visible_all,
  array_agg(rel ORDER BY rel) FILTER (WHERE NOT visible) AS missing_or_restricted
FROM checks;

-- S1. Somar a preflight-admin.sql, blocos 1–3. A união inclui resultados fora dos dois códigos.
WITH targets(id,code,reported) AS (VALUES
  ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50'::uuid,'IMP-00023','828b38a7-9250-48f5-9633-6f11b4183015'::uuid),
  ('e5c7fbb5-fc64-447a-b2af-01817517c57b','IMP-00015','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a')
), projects AS (
  SELECT p.id,p.code,p.owner_id,p.core_property_id,
    (p.operational_status='operacao' AND p.core_property_id IS NOT NULL) IS TRUE AS eligible,
    (p.id IN (SELECT id FROM targets) OR p.core_property_id IN (SELECT reported FROM targets)) IS TRUE AS held,
    (p.status='ativo' AND (p.id,p.code,p.core_property_id) IN (SELECT * FROM targets)) IS TRUE AS matches
  FROM public.implementation_projects p
), people AS (
  SELECT owner_id FROM projects WHERE held AND owner_id IS NOT NULL
  UNION SELECT owner_id FROM public.implementation_owners WHERE implementation_id IN (SELECT id FROM projects WHERE held)
), legacy AS (
  SELECT implementation_id,expires_at,revoked_at FROM public.owner_portal_invitations
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.owner_intake_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.proposal_share_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.implementation_field_links
  UNION ALL SELECT implementation_id,expires_at,revoked_at FROM public.implementation_survey_links
)
SELECT statement_timestamp() AS observed_at,count(*) AS projects,count(core_property_id) AS linked,
  count(*) FILTER (WHERE eligible) AS eligible,count(*) FILTER (WHERE held) AS identified,
  count(*) FILTER (WHERE held AND eligible) AS withheld_job,
  count(*) FILTER (WHERE NOT held AND eligible) AS remaining_job,
  count(*) FILTER (WHERE held AND matches AND eligible)=2 AND count(*) FILTER (WHERE held)=2
    AND count(*) FILTER (WHERE code IN (SELECT code FROM targets))=2 AS exact_inversion,
  count(*) FILTER (WHERE code='IMP-00024')=1 AND count(*) FILTER (WHERE code='IMP-00024'
    AND core_property_id IS NULL AND NOT held)=1 AS a106_unlinked,
  count(*) FILTER (WHERE code='IMP-00007')=1 AND count(*) FILTER (WHERE code='IMP-00007'
    AND NOT held AND NOT eligible)=1 AS imp07_outside,
  (SELECT count(*) FROM legacy WHERE implementation_id IN (SELECT id FROM projects WHERE held)
     AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>=now())) AS legacy_live,
  (SELECT count(*) FROM public.owner_portal_accounts a WHERE a.owner_id IN (SELECT owner_id FROM people)
    AND (EXISTS (SELECT FROM public.owner_tasks t WHERE t.owner_id=a.owner_id AND t.implementation_id IS NULL)
      OR EXISTS (SELECT FROM public.attachments x WHERE x.owner_id=a.owner_id AND x.implementation_id IS NULL))
  ) AS accounts_unscoped_objects,
  (SELECT count(*) FROM storage.objects o WHERE o.bucket_id='owner-attachments'
    AND lower(split_part(o.name,'/',1)) IN (SELECT owner_id::text FROM people)
    AND NOT EXISTS (SELECT FROM public.attachments a WHERE a.storage_path=o.name)) AS objects_missing_metadata
FROM projects;

-- S2. Todas as competências. Conferir rows_in_scope. Não copiar reservation_key para relatórios.
-- Chave compatível com o bloco B de conciliacao.sql da #50 em 9646b4f0 (somente Core).
WITH pilot AS (
  SELECT id FROM public.implementation_projects
  WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
    OR id IN ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50','e5c7fbb5-fc64-447a-b2af-01817517c57b')
    OR core_property_id IN ('828b38a7-9250-48f5-9633-6f11b4183015','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a')
), refs AS (
  SELECT DISTINCT l.id,l.implementation_id,l.revoked_at IS NULL AND l.expires_at>now() AS current_link,
    CASE WHEN pg_input_is_valid(j.v #>> '{}','uuid') THEN (j.v #>> '{}')::uuid END AS reservation_id
  FROM public.owner_workspace_links l
  CROSS JOIN LATERAL jsonb_path_query(l.snapshot,'$.months[*].reservations[*].id') j(v)
), stays AS (
  SELECT r.id,r.implementation_id,r.central_reservation_id,to_char(r.checkin_date,'YYYY-MM') AS period,
    to_char(r.checkout_date,'YYYY-MM') AS departure,cardinality(r.manual_amounts)>0 AS manual
  FROM public.payout_reservations r WHERE r.implementation_id IN (SELECT id FROM pilot)
    OR r.id IN (SELECT payout_reservation_id FROM public.op_tasks WHERE implementation_id IN (SELECT id FROM pilot))
    OR r.id IN (SELECT reservation_id FROM public.payout_reservation_adjustments WHERE implementation_id IN (SELECT id FROM pilot))
    OR r.id IN (SELECT reservation_id FROM refs WHERE implementation_id IN (SELECT id FROM pilot))
)
SELECT statement_timestamp() AS observed_at,count(*) OVER () AS rows_in_scope,
  CASE WHEN p.code ~ '^(IMP|TEST)-[0-9]{1,9}$' THEN p.code END AS code,
  s.implementation_id IN (SELECT id FROM pilot) AS in_pilot_scope,
  encode(sha256(convert_to(s.central_reservation_id::text,'UTF8')),'hex') AS reservation_key,
  row_number() OVER (ORDER BY p.code,s.period,s.id) AS local_sequence,s.period,s.departure,s.manual,
  (SELECT count(*) FROM public.payout_reservation_adjustments WHERE reservation_id=s.id) AS adjustments,
  (SELECT count(*) FROM public.payout_reservation_adjustments WHERE reservation_id=s.id
    AND (implementation_id IS DISTINCT FROM s.implementation_id OR competence IS DISTINCT FROM s.period)) AS adjustments_mismatch,
  (SELECT count(*) FROM public.op_reservation_preparation WHERE reservation_id=s.id) AS preparation,
  tasks.*,
  (SELECT count(*) FROM refs WHERE reservation_id=s.id) AS published_versions,
  (SELECT count(*) FROM refs WHERE reservation_id=s.id AND current_link) AS current_versions,
  (SELECT count(*) FROM refs WHERE reservation_id=s.id AND implementation_id IS DISTINCT FROM s.implementation_id) AS cross_versions,
  (SELECT count(*) FROM public.payout_transfers WHERE implementation_id=s.implementation_id AND competence=s.period) AS month_transfers,
  (SELECT count(*) FROM public.payout_payment_requests WHERE implementation_id=s.implementation_id AND competence=s.period) AS month_requests,
  (SELECT count(*) FROM public.property_expenses WHERE implementation_id=s.implementation_id
    AND to_char(occurred_on,'YYYY-MM')=s.period AND charged_to_owner) AS month_owner_expenses
FROM stays s LEFT JOIN public.implementation_projects p ON p.id=s.implementation_id
CROSS JOIN LATERAL (
  SELECT count(*) AS tasks,count(*) FILTER (WHERE kind='limpeza') AS cleanings,
    count(*) FILTER (WHERE kind='limpeza' AND status='pendente') AS cleanings_pending,
    count(*) FILTER (WHERE implementation_id IS DISTINCT FROM s.implementation_id) AS tasks_mismatch,
    min(to_char(due_date,'YYYY-MM')) AS first_due,
    coalesce(sum((SELECT count(*) FROM public.op_task_team WHERE task_id=t.id)),0) AS team,
    coalesce(sum((SELECT count(*) FROM public.op_task_checklist WHERE task_id=t.id)),0) AS checklist,
    coalesce(sum((SELECT count(*) FROM public.op_expenses WHERE task_id=t.id)),0) AS task_expenses
  FROM public.op_tasks t WHERE t.payout_reservation_id=s.id
) tasks ORDER BY local_sequence;

-- S3. Projeção das regras de leitura por conta em 0099 e C1, sem executar RPCs ou simular sessões.
-- "off" = após instalar, sem retenção. "hold" = corte ativado ou retenção externa mantida.
-- Apenas contagens por ficha e totais distintos. Nenhum identificador de conta ou publicação na saída.
WITH projects AS (
  SELECT p.id,p.code,p.owner_id,p.status='ativo' AND p.operational_status='operacao'
      AND p.core_property_id IS NOT NULL AND o.lifecycle_status='ativo' AS operational_owner,
    CASE WHEN p.owner_id IS NULL OR o.id IS NULL THEN 'sem_cadastro'
         WHEN p.core_owner_id IS NULL OR o.core_owner_id IS NULL THEN 'ausente'
         WHEN p.core_owner_id<>o.core_owner_id THEN 'divergente'
         WHEN EXISTS (SELECT FROM public.owner_records d WHERE d.core_owner_id=o.core_owner_id AND d.id<>o.id)
           THEN 'duplicado'
         ELSE 'coincidente' END AS identity_state,
    (p.id IN ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50','e5c7fbb5-fc64-447a-b2af-01817517c57b')
      OR p.core_property_id IN ('828b38a7-9250-48f5-9633-6f11b4183015','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'))
      IS TRUE AS held
  FROM public.implementation_projects p LEFT JOIN public.owner_records o ON o.id=p.owner_id
), events AS (
  SELECT id,CASE WHEN owner_visible THEN implementation_id END AS project FROM public.implementation_timeline_updates
  UNION ALL SELECT id,CASE WHEN owner_visible THEN implementation_id END FROM public.implementation_inspections
  UNION ALL SELECT id,CASE WHEN done_at IS NOT NULL THEN implementation_id END FROM public.implementation_timeline_steps
  UNION ALL SELECT e.id,CASE WHEN c.category IN ('compra','vistoria','manutencao','higienizacao') THEN c.implementation_id END
    FROM public.property_history_events e JOIN public.property_history_cases c ON c.id=e.case_id
), versions AS (
  SELECT l.implementation_id,l.snapshot,l.owner_id,l.revoked_at IS NULL AND l.expires_at>now() AS live,
    row_number() OVER (PARTITION BY l.implementation_id ORDER BY l.created_at DESC,l.id DESC) AS rn
  FROM public.owner_workspace_links l
), last_version AS (
  SELECT v.implementation_id,v.owner_id,v.live,
    (v.snapshot->>'implementationId'=v.implementation_id::text AND jsonb_typeof(v.snapshot->'months')='array'
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v.snapshot->'months')='array'
        THEN v.snapshot->'months' ELSE '[]'::jsonb END) mm(m)
      WHERE jsonb_typeof(m->'reservations') IS DISTINCT FROM 'array' OR EXISTS (
        SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m->'reservations')='array'
          THEN m->'reservations' ELSE '[]'::jsonb END) rr(r)
        WHERE NOT EXISTS (SELECT FROM public.payout_reservations b WHERE b.implementation_id=v.implementation_id
          AND b.id=CASE WHEN pg_input_is_valid(r->>'id','uuid') THEN (r->>'id')::uuid END)))
    AND (NOT (v.snapshot ? 'history') OR jsonb_typeof(v.snapshot->'history')='array')
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v.snapshot->'history')='array'
          THEN v.snapshot->'history' ELSE '[]'::jsonb END) hh(h)
      WHERE NOT (SELECT count(*)=1 AND count(*) FILTER (WHERE e.project=v.implementation_id)=1
        FROM events e WHERE e.id=CASE WHEN pg_input_is_valid(h->>'id','uuid') THEN (h->>'id')::uuid END))
    ) IS TRUE AS traceable
  FROM versions v WHERE rn=1
), projects_by_account AS (
  SELECT p.*,a.id AS account,
    (a.role IN ('titular','coproprietario') AND EXISTS (SELECT FROM versions v
       WHERE v.implementation_id=p.id AND v.live AND v.owner_id=p.owner_id)) IS TRUE AS legacy,
    (a.owner_id=p.owner_id AND a.role IN ('titular','coproprietario')
      AND NOT EXISTS (SELECT FROM public.implementation_owners m
        WHERE m.implementation_id=p.id AND m.owner_id=p.owner_id
          AND m.role IS DISTINCT FROM CASE WHEN a.role='titular' THEN 'proprietario' ELSE 'coproprietario' END)
      AND (a.role='titular' OR EXISTS (SELECT FROM public.implementation_owners m
        WHERE m.implementation_id=p.id AND m.owner_id=p.owner_id AND m.role='coproprietario'))
      AND p.operational_owner) IS TRUE AS role_ok,
    (a.owner_id=p.owner_id AND p.identity_state='coincidente') IS TRUE AS account_identity,
    (l.live AND l.owner_id=p.owner_id) IS TRUE AS last_current,
    l.traceable IS TRUE AS traceable
  FROM projects p LEFT JOIN last_version l ON l.implementation_id=p.id
  LEFT JOIN public.owner_portal_accounts a ON a.owner_id=p.owner_id OR EXISTS (
    SELECT FROM public.implementation_owners m WHERE m.implementation_id=p.id AND m.owner_id=a.owner_id)
), rights AS (
  SELECT *,role_ok AND account_identity AND last_current AND traceable AS after_install
  FROM projects_by_account
), account_stats AS (
  SELECT id,grouping(id) AS total,
    count(DISTINCT account) AS linked_accounts,
    count(DISTINCT account) FILTER (WHERE account_identity) AS account_identity_ok,
    count(DISTINCT account) FILTER (WHERE account_identity AND role_ok) AS recipient_ok,
    count(DISTINCT account) FILTER (WHERE legacy) AS legacy_accounts,
    count(DISTINCT account) FILTER (WHERE after_install) AS off_accounts,
    count(DISTINCT account) FILTER (WHERE after_install AND NOT held) AS hold_accounts,
    count(DISTINCT account) FILTER (WHERE legacy AND NOT after_install) AS accounts_losing_any_off,
    count(DISTINCT account) FILTER (WHERE legacy AND (NOT after_install OR held)) AS accounts_losing_any_hold,
    count(*) FILTER (WHERE legacy AND NOT after_install) AS lost_pairs_off,
    count(*) FILTER (WHERE legacy AND NOT after_install AND role_ok AND last_current AND traceable) AS lost_pairs_identity_only,
    count(*) FILTER (WHERE after_install AND held) AS extra_pairs_held,
    count(DISTINCT id) FILTER (WHERE legacy) AS publications_legacy,
    count(DISTINCT id) FILTER (WHERE after_install) AS publications_off,
    count(DISTINCT id) FILTER (WHERE after_install AND NOT held) AS publications_hold,
    count(DISTINCT id) FILTER (WHERE last_current AND NOT traceable) AS last_untraceable
  FROM rights GROUP BY GROUPING SETS ((id),())
), version_stats AS (
  SELECT p.id,grouping(p.id) AS total,count(v.implementation_id) AS publications,
    count(*) FILTER (WHERE v.live) AS live_versions,
    count(*) FILTER (WHERE v.live AND v.owner_id=p.owner_id) AS legacy_link_candidates,
    count(*) FILTER (WHERE v.live AND v.owner_id=p.owner_id AND p.identity_state='coincidente') AS live_identity_ok
  FROM projects p LEFT JOIN versions v ON v.implementation_id=p.id GROUP BY GROUPING SETS ((p.id),())
)
SELECT statement_timestamp() AS observed_at,count(*) OVER () AS rows_in_scope,
  CASE WHEN a.total=1 THEN 'TOTAL' WHEN p.code ~ '^(IMP|TEST)-[0-9]{1,9}$' THEN p.code END AS code,
  p.held,p.identity_state,
  CASE WHEN a.total=1 THEN (SELECT count(*) FROM public.owner_portal_accounts) END AS registered_accounts,
  a.linked_accounts,a.account_identity_ok,a.recipient_ok,a.legacy_accounts,a.off_accounts,a.hold_accounts,
  a.legacy_accounts-a.off_accounts AS accounts_losing_all_off,
  a.legacy_accounts-a.hold_accounts AS accounts_losing_all_hold,
  a.accounts_losing_any_off,a.accounts_losing_any_hold,a.lost_pairs_off,a.lost_pairs_identity_only,a.extra_pairs_held,
  v.publications,v.live_versions,v.legacy_link_candidates,v.live_identity_ok,a.last_untraceable,
  a.publications_legacy,a.publications_off,a.publications_hold
FROM account_stats a JOIN version_stats v ON v.total=a.total AND v.id IS NOT DISTINCT FROM a.id
LEFT JOIN projects p ON p.id=a.id
ORDER BY a.total DESC,code;
