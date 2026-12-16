-- OC-Admin-01. Apenas Stayo Adm, 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- SELECT único. Visibilidade parcial não autoriza conclusões. Não lê segredos.
-- Candidata local não significa carteira autorizada, cobertura ou job executado.
SELECT x.utc,x.visibilidade,x.infra,x.fichas,x.titulares,x.piloto,x.outros
FROM (
  WITH alvos(codigo,local_id,oficial) AS (VALUES
    ('IMP-00023','aa6bcfe3-daff-48a8-b5da-7968fcb68e50'::uuid,'8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid),
    ('IMP-00015','e5c7fbb5-fc64-447a-b2af-01817517c57b','828b38a7-9250-48f5-9633-6f11b4183015'),
    ('IMP-00024',null,'179ea1e1-2512-497b-9d3e-05c4c4c15cd8')
  ), acesso AS (
    SELECT NOT pg_is_in_recovery() AND count(*)=2 AND bool_and(c.relkind IN ('r','p')
      AND has_schema_privilege(c.relnamespace,'USAGE') AND has_table_privilege(c.oid,'SELECT')
      AND NOT row_security_active(c.oid)) AS ok
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND c.relname IN ('implementation_projects','owner_records')
  ), chaves AS (
    SELECT col,EXISTS (
      SELECT FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_index i ON i.indrelid=a.attrelid
      JOIN pg_catalog.pg_opclass op ON op.oid=i.indclass[0]
      JOIN pg_catalog.pg_am am ON am.oid=op.opcmethod
      WHERE a.attrelid=rel AND a.attname=col AND a.atttypid='uuid'::regtype AND NOT a.attisdropped
        AND i.indisunique AND i.indimmediate AND i.indisvalid AND i.indisready AND i.indislive
        AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum AND i.indexprs IS NULL
        AND am.amname='btree' AND op.opcnamespace='pg_catalog'::regnamespace AND op.opcname='uuid_ops'
        AND (i.indpred IS NULL OR pg_get_expr(i.indpred,i.indrelid)=format('(%I IS NOT NULL)',a.attname))
    ) AS unica FROM (VALUES ('public.implementation_projects'::regclass,'core_property_id'),
       ('public.owner_records'::regclass,'core_owner_id')) k(rel,col)
  ), titulares AS (
    SELECT id,core_owner_id,lifecycle_status,count(*) OVER (PARTITION BY core_owner_id) AS n
    FROM public.owner_records
  ), fichas AS (
    SELECT p.id,p.code,p.owner_id,p.core_property_id,p.core_owner_id,p.status='ativo' AS ativa,p.operational_status='operacao' AS em_operacao,
      (p.operational_status='operacao' AND p.core_property_id IS NOT NULL) IS TRUE AS job,
      o.core_owner_id AS titular, o.lifecycle_status='ativo' AND o.n=1 AS unico_ativo,
      count(*) OVER (PARTITION BY p.core_property_id) AS n,
      p.code='IMP-00007' OR EXISTS (SELECT FROM alvos a WHERE p.code=a.codigo
        OR p.id=a.local_id OR p.core_property_id=a.oficial) AS retida
    FROM public.implementation_projects p LEFT JOIN titulares o ON o.id=p.owner_id
  ), carteiras AS (
    SELECT o.id
    FROM titulares o JOIN fichas f ON (f.ativa OR f.em_operacao) AND (f.owner_id=o.id OR f.core_owner_id=o.core_owner_id)
    WHERE o.core_owner_id IS NOT NULL AND o.lifecycle_status='ativo' AND o.n=1
    GROUP BY o.id
    HAVING bool_and((f.owner_id=o.id AND f.core_owner_id=o.core_owner_id
                    AND f.ativa AND f.job AND f.n=1 AND NOT f.retida) IS TRUE)
  ), piloto AS (
    SELECT a.codigo,format('%s id=%s destino=%s job=%s',a.codigo,
        CASE WHEN f.id IS NULL THEN 'ausente' WHEN a.local_id IS NULL THEN 'só-código'
             WHEN a.local_id=f.id THEN 'ok' ELSE 'divergente' END,
        CASE WHEN f.id IS NULL THEN '-' WHEN f.core_property_id IS NULL THEN 'sem-vínculo'
             WHEN f.core_property_id=a.oficial THEN 'esperado'
             WHEN d.codigo='IMP-00023' THEN 'RV-A206' WHEN d.codigo='IMP-00015' THEN 'VE-D306'
             WHEN d.codigo='IMP-00024' THEN 'RV-A106' ELSE 'outro' END, f.job) AS resumo
    FROM alvos a LEFT JOIN fichas f ON f.code=a.codigo LEFT JOIN alvos d ON d.oficial=f.core_property_id
  )
  SELECT to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS utc,
    CASE WHEN ok THEN '2/2 SELECT sem RLS efetiva' ELSE 'BLOQUEADO' END AS visibilidade,
    CASE WHEN ok THEN format('unique imóvel=%s titular=%s RPC=%s schema=%s',
       (SELECT unica FROM chaves WHERE col='core_property_id'),
       (SELECT unica FROM chaves WHERE col='core_owner_id'),
       to_regprocedure('public.owner_calendar_access(text,jsonb)') IS NOT NULL,
       to_regnamespace('owner_calendar_private') IS NOT NULL) END AS infra,
    CASE WHEN ok THEN (SELECT format('total=%s vinculadas=%s job=%s ativas no job=%s retidas no job=%s',
        count(*),count(core_property_id),count(*) FILTER (WHERE job),
        count(*) FILTER (WHERE job AND ativa),count(*) FILTER (WHERE job AND retida)) FROM fichas) END AS fichas,
    CASE WHEN ok THEN (SELECT format('vinculadas sem titular local=%s identidade ausente=%s divergente=%s coincidente=%s elegíveis isoladas=%s carteiras candidatas=%s duplicados=%s',
        count(*) FILTER (WHERE owner_id IS NULL),
        count(*) FILTER (WHERE core_owner_id IS NULL OR titular IS NULL),
        count(*) FILTER (WHERE core_owner_id<>titular), count(*) FILTER (WHERE core_owner_id=titular),
        count(*) FILTER (WHERE ativa AND job AND core_owner_id=titular AND unico_ativo AND n=1 AND NOT retida),
        (SELECT count(*) FROM carteiras),
        (SELECT count(DISTINCT core_owner_id) FROM titulares WHERE n>1))
        FROM fichas WHERE core_property_id IS NOT NULL) END AS titulares,
    CASE WHEN ok THEN (SELECT string_agg(resumo,' | ' ORDER BY codigo) FROM piloto) END AS piloto,
    CASE WHEN ok THEN (SELECT format('IMP-00007=%s no job=%s outros retidos=%s',
        count(*) FILTER (WHERE code='IMP-00007'),count(*) FILTER (WHERE code='IMP-00007' AND job),
        count(*) FILTER (WHERE retida AND code<>'IMP-00007' AND code NOT IN (SELECT codigo FROM alvos)))
        FROM fichas) END AS outros
  FROM acesso
) x;
