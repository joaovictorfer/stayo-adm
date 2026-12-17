-- Conferência somente leitura no Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Comparar os dez bytes anteriores à codificação Base32 de owner-portal-code.ts.
-- Sem retornar nomes, IDs, endereços, códigos ou credenciais. Uma conta pode
-- continuar sem convite ou imóveis. A verificação não autoriza nenhum acesso.
SELECT a.instante, a.integral, a.rls, a.relacao,
  CASE WHEN a.integral THEN (
    WITH enderecos AS (
      SELECT id, lifecycle_status,
        substring(sha256(convert_to('stayo-owner-portal:v1:' || id::text,'UTF8')) FROM 1 FOR 10) AS prefixo,
        (nullif(btrim(name),'') IS NOT NULL AND btrim(name) !~ '[[:space:]]'
         AND nullif(btrim(email),'') IS NULL AND nullif(btrim(phone),'') IS NULL
         AND nullif(btrim(document),'') IS NULL) AS so_nome
      FROM public.owner_records
    )
    SELECT jsonb_build_object(
      'cadastros',count(*), 'codigos_distintos',count(DISTINCT prefixo),
      'sem_codigo',count(*) FILTER (WHERE prefixo IS NULL),
      'arquivados',count(*) FILTER (WHERE lifecycle_status='inativo'),
      'so_primeiro_nome',count(*) FILTER (WHERE so_nome),
      'com_conta',count(*) FILTER (WHERE EXISTS
        (SELECT FROM public.owner_portal_accounts pa WHERE pa.owner_id=e.id)),
      'com_conta_e_perfil_compativel',count(*) FILTER (WHERE e.lifecycle_status IN ('ativo','prospect')
        AND EXISTS (SELECT FROM public.owner_portal_accounts pa WHERE pa.owner_id=e.id
        AND pa.role::text IN ('titular','coproprietario','representante_legal'))),
      'com_varias_fichas',count(*) FILTER (WHERE
        (SELECT count(*) FROM public.implementation_projects p WHERE p.owner_id=e.id)>1)
    ) FROM enderecos e
  ) END AS resumo
FROM (
  SELECT statement_timestamp() AS instante,
    NOT pg_is_in_recovery() AND count(*)=3 AND bool_and(c.relkind='r'
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) AS integral,
    count(*) FILTER (WHERE c.relrowsecurity) AS rls,
    (SELECT count(*) FROM pg_catalog.pg_constraint k
     JOIN pg_catalog.pg_attribute f ON f.attrelid=k.conrelid AND f.attname='owner_id'
     JOIN pg_catalog.pg_attribute t ON t.attrelid=k.confrelid AND t.attname='id'
     WHERE k.conrelid='public.owner_portal_accounts'::regclass
       AND k.confrelid='public.owner_records'::regclass
       AND k.contype='f' AND k.convalidated AND k.conkey=ARRAY[f.attnum]
       AND k.confkey=ARRAY[t.attnum]) AS relacao
  FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
  AND c.relname IN ('owner_records','owner_portal_accounts','implementation_projects')
) a;
