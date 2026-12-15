-- Apenas Stayo Adm. Executar cada bloco no momento indicado, com visibilidade integral.
-- Antes e depois. Não selecionar command, parâmetros HTTP, corpo de resposta ou mensagens de erro.
SELECT now() AS observed_at,j.jobid,j.active,j.schedule,count(d.jobid) AS runs_7d,
 count(*) FILTER(WHERE d.status='succeeded') AS sql_ok_7d,
 count(*) FILTER(WHERE d.status='failed') AS sql_failed_7d,max(d.end_time) AS last_sql_end
FROM cron.job j LEFT JOIN cron.job_run_details d ON d.jobid=j.jobid AND d.start_time>=now()-interval '7 days'
WHERE j.jobname='sync-upcoming-reservations' OR j.command ILIKE '%/jobs/sync-reservations%'
GROUP BY j.jobid,j.active,j.schedule;

-- Exclusivamente após instalação aprovada. Conferir as 96 proteções e 9 políticas.
-- Depois da instalação, guardar a versão para a aprovação específica de cada transição.
-- Usar o JSON aprovado como entrada fixa. Não recalcular a versão no comando do corte.
SELECT now() AS observed_at,c.active,c.resume_pending,c.external_hold,c.revision,
  (c.active OR c.resume_pending) AS effective_write_hold,
  c1.scope_version() AS scope_version,
  c.baseline=c1.continuity() AS matches_baseline,
  (SELECT count(*) FROM c1.upload_leases) AS pending_operations,
  (SELECT min(started_at) FROM c1.upload_leases) AS oldest_pending,
  (SELECT count(*) FROM pg_trigger t JOIN pg_class r ON t.tgrelid=r.oid
    WHERE r.relnamespace='public'::regnamespace AND t.tgenabled IN ('O','A')
    AND t.tgfoid='c1.write_guard()'::regprocedure) AS enabled_guards,
  (SELECT count(*) FROM pg_policies WHERE schemaname IN ('public','storage')
    AND left(policyname,3)='c1_' AND permissive='RESTRICTIVE') AS restrictive_policies
FROM c1.control c WHERE singleton;

-- Histórico confirmado. Para as recusas de versão, consultar também os eventos
-- C1_VERSION_MISMATCH do log PostgreSQL e guardar apenas os dados sanitizados.
SELECT id,event,active,changed_at,changed_by,scope_version->>'revision' AS approved_revision,
  scope_version->'derived' AS approved_dependencies
FROM c1.changes ORDER BY id DESC LIMIT 10;
