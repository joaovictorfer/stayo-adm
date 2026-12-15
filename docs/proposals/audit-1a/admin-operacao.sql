-- Diagnóstico somente leitura. Executar cada consulta separadamente no Stayo Adm confirmado.
-- A ausência de linhas sob RLS não prova que os registros não existam.
-- As três fichas delimitam a auditoria. A rotina real é global.

-- 1. Competência do check-in. Inclui os três meses do job mesmo quando vazios
-- e todas as competências com reservas. Não comprova recebimento do APP nem execução do job.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
scope AS (
  SELECT a.code, count(p.id) AS matches,
         CASE WHEN count(p.id)=1 THEN min(p.id::text)::uuid END AS id
  FROM pilot a LEFT JOIN public.implementation_projects p ON p.code=a.code GROUP BY a.code
), ref AS (
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today,
         date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')::date AS first_month
), windows AS (
  SELECT s.code, (ref.first_month+n * interval '1 month')::date AS period
  FROM scope s CROSS JOIN ref CROSS JOIN generate_series(0,2) n
  UNION
  SELECT s.code,date_trunc('month',r.checkin_date::timestamp)::date
  FROM scope s JOIN public.payout_reservations r ON s.id=r.implementation_id
), sources AS (
  SELECT s.code, s.matches, s.id,
         p.operational_status='operacao' AND p.core_property_id IS NOT NULL AS job_scope,
         (SELECT count(*) FROM public.payout_reservations x WHERE x.implementation_id=s.id) AS n_res,
         (SELECT count(*) FROM public.payout_transfers x WHERE x.implementation_id=s.id) AS n_pay,
         (SELECT count(*) FROM public.op_tasks x WHERE x.implementation_id=s.id) AS n_tasks
  FROM scope s LEFT JOIN public.implementation_projects p ON p.id=s.id
), rolls AS (
  SELECT s.code, s.matches, s.job_scope, w.period,
         w.period >= ref.first_month AND w.period < ref.first_month+interval '3 months' AS in_window,
         greatest(s.n_res,s.n_pay,s.n_tasks)>1000 AS exceeds_history_cap,
         EXISTS (SELECT 1 FROM public.payout_transfers f
                 WHERE f.implementation_id=s.id AND f.competence=to_char(w.period,'YYYY-MM')) AS paid,
         ref.today, r.id, r.central_reservation_id, r.checkout_date, r.created_at,
         r.created_by IS NULL AS creator_missing,
         cardinality(r.manual_amounts)>0 AS manual,
         r.payout_flow='platform_auto' AND r.owner_direct_cents>0
           AND NOT coalesce(r.missing_amounts && ARRAY['owner_direct','payout_pending']::text[],false) AS direct_shield,
         EXISTS (SELECT 1 FROM public.op_reservation_preparation k WHERE k.reservation_id=r.id) AS prepared,
         EXISTS (SELECT 1 FROM public.payout_reservation_adjustments a WHERE a.reservation_id=r.id) AS adjusted,
         t.*
  FROM sources s JOIN windows w ON s.code=w.code CROSS JOIN ref
  LEFT JOIN public.payout_reservations r ON r.implementation_id=s.id
       AND r.checkin_date>=w.period AND r.checkin_date<w.period+interval '1 month'
  LEFT JOIN LATERAL (
    SELECT count(*) AS linked,
           bool_or(x.implementation_id IS DISTINCT FROM s.id) AS wrong_property,
           bool_or(x.implementation_id=s.id AND (x.completed_at IS NOT NULL OR x.status ~* 'conclu|cancel|feito|done')) AS task_shield,
           bool_or(x.status='pendente') AS pending,
           bool_or(x.status='em_andamento') AS running,
           bool_or(x.cleaning_date_override) AS override_set,
           bool_or(x.kind='limpeza' AND x.status='pendente' AND NOT x.cleaning_date_override
                   AND x.due_date IS DISTINCT FROM r.checkout_date) AS due_drift,
           bool_or(x.status='pendente' AND EXISTS (SELECT 1 FROM public.op_task_team g WHERE g.task_id=x.id)) AS has_team,
           bool_or(x.status='pendente' AND EXISTS (SELECT 1 FROM public.op_task_checklist c WHERE c.task_id=x.id)) AS has_checklist,
           bool_or(x.status='pendente' AND EXISTS (SELECT 1 FROM public.op_expenses e WHERE e.task_id=x.id)) AS has_expense
    FROM public.op_tasks x WHERE x.payout_reservation_id=r.id
  ) t ON true
), risk AS (
  SELECT rolls.*,
         job_scope AND in_window AND NOT exceeds_history_cap AND NOT paid
           AND central_reservation_id IS NOT NULL AND NOT manual AND NOT adjusted
           AND NOT direct_shield AND NOT coalesce(task_shield,false) AS deletable_if_invalid
  FROM rolls
)
SELECT code,matches,to_char(period,'YYYY-MM') AS competence,job_scope,in_window,exceeds_history_cap,paid,
       count(id) AS reservations,count(central_reservation_id) AS imported,
       count(central_reservation_id) FILTER (WHERE creator_missing) AS no_created_by,
       max((created_at AT TIME ZONE 'America/Sao_Paulo')::date) FILTER (WHERE central_reservation_id IS NOT NULL) AS last_imported_row_created,
       count(id) FILTER (WHERE checkout_date>=today AND linked=0) AS upcoming_no_task,
       count(id) FILTER (WHERE linked>1) AS multiple_tasks,
       count(id) FILTER (WHERE wrong_property) AS mismatched_tasks,
       count(id) FILTER (WHERE override_set) AS overridden,
       count(id) FILTER (WHERE due_drift) AS pending_due_drift,
       count(id) FILTER (WHERE task_shield) AS protected_by_task,
       count(id) FILTER (WHERE prepared) AS with_preparation,
       count(id) FILTER (WHERE deletable_if_invalid) AS conditional_deletion,
       count(id) FILTER (WHERE deletable_if_invalid AND pending) AS conditional_pending_loss,
       count(id) FILTER (WHERE deletable_if_invalid AND running) AS conditional_running_unlink,
       count(id) FILTER (WHERE deletable_if_invalid AND prepared) AS conditional_preparation_loss,
       count(id) FILTER (WHERE deletable_if_invalid AND has_team) AS conditional_team_loss,
       count(id) FILTER (WHERE deletable_if_invalid AND has_checklist) AS conditional_checklist_loss,
       count(id) FILTER (WHERE deletable_if_invalid AND has_expense) AS conditional_expense_unlink
FROM risk GROUP BY code,matches,period,job_scope,in_window,exceeds_history_cap,paid ORDER BY code,period;
-- Risco condicional = somente se o APP deixar de listar como válida ou o recebível virar 404.
-- Não equivale a previsão de exclusão. O limite pode ser mascarado por paginação ou RLS.
-- Ausência de criador não identifica a origem da escrita. As contagens se sobrepõem.

-- 2. Limpezas por vencimento. Sem vínculo pode significar criação manual ou desvinculação.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
scope AS (
  SELECT a.code, min(p.id::text)::uuid AS id
  FROM pilot a JOIN public.implementation_projects p ON p.code=a.code
  GROUP BY a.code HAVING count(p.id)=1
)
SELECT s.code,to_char(t.due_date,'YYYY-MM') AS due_period,
       count(*) AS cleanings, count(*) FILTER(WHERE t.payout_reservation_id IS NULL) AS unlinked,
       count(*) FILTER(WHERE t.status='pendente') AS pending,
       count(*) FILTER(WHERE t.status='em_andamento') AS running,
       count(*) FILTER(WHERE t.status='concluida') AS completed,
       count(*) FILTER(WHERE t.status='cancelada') AS cancelled,
       count(*) FILTER(WHERE t.payout_reservation_id IS NOT NULL AND r.id IS NULL) AS missing_or_hidden,
       count(*) FILTER(WHERE r.id IS NOT NULL AND r.implementation_id<>s.id) AS property_mismatch,
       count(*) FILTER(WHERE r.id IS NOT NULL AND t.cleaning_date_override AND
         (t.due_date<r.checkout_date OR EXISTS (
           SELECT 1 FROM public.payout_reservations b
           WHERE b.implementation_id=r.implementation_id AND b.id<>r.id
             AND b.checkin_date>=r.checkout_date AND b.checkin_date<t.due_date
         ))) AS override_outside_window
FROM scope s JOIN public.op_tasks t ON t.implementation_id=s.id AND t.kind='limpeza'
LEFT JOIN public.payout_reservations r ON r.id=t.payout_reservation_id
GROUP BY 1,2 ORDER BY 1,2;

-- 3. Catálogo. Não retorna corpos de função, políticas, consultas ou conteúdo de reservas.
SELECT c.relname AS relation,
       count(*) FILTER (WHERE t.tgenabled IN ('O','A') AND p.proname='op_reservation_routine_sync'
                        AND (t.tgtype::int & 4)<>0) AS enabled_insert,
       count(*) FILTER (WHERE t.tgenabled IN ('O','A') AND p.proname='op_reservation_routine_sync'
                        AND (t.tgtype::int & 16)<>0) AS enabled_update,
       count(*) FILTER (WHERE t.tgenabled IN ('O','A') AND p.proname='op_reservation_routine_sync'
                        AND (t.tgtype::int & 8)<>0) AS enabled_delete,
       count(*) FILTER (WHERE t.tgenabled IN ('O','A') AND p.proname<>'op_reservation_routine_sync') AS other_enabled
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
LEFT JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid AND NOT t.tgisinternal
LEFT JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE n.nspname='public' AND c.relname IN ('payout_reservations','op_tasks')
GROUP BY 1 ORDER BY 1;

SELECT tablename,cmd,count(*) AS policies,
       count(*) FILTER (WHERE coalesce(qual,'') ILIKE '%operations%') AS using_mentions_operations,
       count(*) FILTER (WHERE coalesce(with_check,'') ILIKE '%operations%') AS check_mentions_operations
FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename IN ('payout_reservations','payout_transfers','op_tasks')
GROUP BY 1,2 ORDER BY 1,2;
-- Menção textual não comprova a permissão efetiva do usuário.

-- Identidade externa e vínculos dependentes. Um índice inválido não garante unicidade.
SELECT c.relname AS relation, a.attname AS key_column,
       count(i.indexrelid) FILTER (WHERE i.indisunique AND i.indisvalid AND i.indisready
         AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum AND
         (i.indpred IS NULL OR lower(regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),
            '[()[:space:]]','','g'))=(a.attname::text||'isnotnull'))) AS unique_non_null
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND NOT a.attisdropped
LEFT JOIN pg_catalog.pg_index i ON i.indrelid=c.oid
WHERE n.nspname='public' AND (c.relname,a.attname) IN
  (('payout_reservations','central_reservation_id'),('op_tasks','payout_reservation_id'))
GROUP BY 1,2 ORDER BY 1;

SELECT a.relname AS dependent,b.relname AS referenced,k.convalidated,
       CASE k.confdeltype WHEN 'n' THEN 'set null' WHEN 'c' THEN 'cascade' WHEN 'r' THEN 'restrict'
            WHEN 'a' THEN 'no action' ELSE 'outro' END AS on_delete,count(*) AS constraints_count
FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class a ON a.oid=k.conrelid
JOIN pg_catalog.pg_class b ON b.oid=k.confrelid
WHERE k.contype='f' AND a.relnamespace='public'::regnamespace AND b.relnamespace='public'::regnamespace
  AND b.relname IN ('payout_reservations','op_tasks')
  AND a.relname IN ('op_tasks','op_task_team','op_task_checklist','op_expenses',
                    'payout_reservation_adjustments','op_reservation_preparation')
GROUP BY 1,2,3,4 ORDER BY 1,2;

-- 4. Checar a disponibilidade do pg_cron. Ausência não exclui agendador gerenciado externo.
SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname='pg_cron') AS pg_cron,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema='cron' AND table_name='job' AND column_name='jobname') AS named_jobs_visible,
       EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema='cron' AND table_name='job_run_details') AS history_visible;

-- 5. Opcional e separado. Usar apenas se as relações e colunas acima forem visíveis.
-- Correspondência de nome é indício, sem consultar comando, corpo, URL, resposta ou credencial.
-- ‘succeeded’ do pg_cron não comprova HTTP 2xx, resultado integral ou competência processada.
WITH candidates AS (
  SELECT jobid,active,schedule IN ('*/15 * * * *','0,15,30,45 * * * *') AS quarter_hour
  FROM cron.job
  WHERE jobname ILIKE '%sync%reserv%' OR jobname ILIKE '%reserv%sync%'
)
SELECT count(DISTINCT c.jobid) AS candidates,
       count(DISTINCT c.jobid) FILTER (WHERE c.active) AS enabled,
       count(DISTINCT c.jobid) FILTER (WHERE c.active AND c.quarter_hour) AS enabled_at_15min,
       count(d.jobid) AS started_7d,
       count(d.jobid) FILTER (WHERE d.status='succeeded') AS sql_succeeded_7d,
       count(d.jobid) FILTER (WHERE d.status='failed') AS sql_failed_7d,
       max(d.start_time AT TIME ZONE 'America/Sao_Paulo') AS last_start_sp,
       max(d.end_time AT TIME ZONE 'America/Sao_Paulo') AS last_end_sp
FROM candidates c LEFT JOIN cron.job_run_details d ON d.jobid=c.jobid
 AND d.start_time>=now()-interval '7 days';

-- 6. Inclui tarefas sem reserva, equipe e despesas ligadas a outra ficha. Competência da execução prevista.
SELECT i.code,to_char(t.due_date,'YYYY-MM') AS due_month,count(*) AS task_count,
       count(*) FILTER (WHERE t.kind='limpeza') AS cleanings,
       count(*) FILTER (WHERE t.payout_reservation_id IS NULL) AS without_reservation,
       count(*) FILTER (WHERE t.started_at IS NOT NULL) AS started,
       count(*) FILTER (WHERE t.completed_at IS NOT NULL) AS completed,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.op_task_team g WHERE g.task_id=t.id)) AS with_team,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.op_task_checklist c WHERE c.task_id=t.id)) AS with_checklist
FROM public.op_tasks t JOIN public.implementation_projects i ON i.id=t.implementation_id
WHERE i.code IN ('IMP-00024','IMP-00023','IMP-00015') GROUP BY 1,2 ORDER BY 1,2;

SELECT i.code AS expense_project,j.code AS task_project,to_char(e.expense_date,'YYYY-MM') AS expense_month,
       count(*) AS expenses,count(e.receipt_path) AS receipt_references,
       count(*) FILTER (WHERE e.status='pago') AS marked_paid,
       count(*) FILTER (WHERE e.task_id IS NULL) AS without_task,
       count(*) FILTER (WHERE t.id IS NOT NULL AND e.implementation_id IS DISTINCT FROM t.implementation_id) AS mismatch
FROM public.op_expenses e LEFT JOIN public.op_tasks t ON t.id=e.task_id
LEFT JOIN public.implementation_projects i ON i.id=e.implementation_id
LEFT JOIN public.implementation_projects j ON j.id=t.implementation_id
WHERE i.code IN ('IMP-00024','IMP-00023','IMP-00015') OR j.code IN ('IMP-00024','IMP-00023','IMP-00015')
GROUP BY 1,2,3 ORDER BY 1,2,3;

-- 7. Opcional, quando pg_cron e histórico estiverem visíveis. Só classifica o texto internamente.
-- Pode haver agendadores gerenciados fora do Postgres. Não executar nenhum comando encontrado.
WITH candidates AS (
 SELECT jobid,active,command ILIKE '%/jobs/sync-reservations%' AS direct_route,
        schedule IN ('*/15 * * * *','0,15,30,45 * * * *') AS quarter_hour
 FROM cron.job WHERE command ILIKE '%/jobs/sync-reservations%'
    OR jobname ILIKE '%sync%reserv%' OR jobname ILIKE '%reserv%sync%'
)
SELECT c.jobid,c.active,c.direct_route,c.quarter_hour,d.start_time,d.end_time,
       CASE WHEN d.status IN ('succeeded','failed','running','starting') THEN d.status ELSE 'unknown' END AS sql_status
FROM candidates c LEFT JOIN LATERAL (
 SELECT start_time,end_time,status FROM cron.job_run_details x WHERE x.jobid=c.jobid
 ORDER BY start_time DESC NULLS LAST,runid DESC LIMIT 5
) d ON true ORDER BY c.jobid,d.start_time DESC NULLS LAST;
