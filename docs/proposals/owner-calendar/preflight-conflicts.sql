-- OC-Admin-03. Só leitura. Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Exigir primario_integral. Não inferir que as pessoas são diferentes porque os cadastros são.
-- Códigos de fichas são os únicos identificadores devolvidos. Vínculo secundário não autoriza acesso.
SELECT a.instante,a.primario_integral,CASE WHEN a.primario_integral THEN (
  WITH fichas AS (
    SELECT p.id,CASE WHEN p.code ~ '^IMP-[0-9]{5}$' THEN p.code ELSE 'outro' END AS codigo,
      p.owner_id,(p.status='ativo' OR p.operational_status='operacao') IS TRUE AS operacional
    FROM public.implementation_projects p
  ), conflitos AS (
    SELECT p.id,p.codigo,p.owner_id,count(*) AS participantes,
      count(*) FILTER (WHERE o.role::text='proprietario') AS principais,
      count(*) FILTER (WHERE o.owner_id IS DISTINCT FROM p.owner_id) AS outros_cadastros,
      array_agg(o.owner_id) AS partes
    FROM fichas p JOIN public.implementation_owners o ON o.implementation_id=p.id
    WHERE p.operacional GROUP BY p.id,p.codigo,p.owner_id
    HAVING count(*)>1 OR bool_or(o.owner_id IS DISTINCT FROM p.owner_id OR o.role::text IS DISTINCT FROM 'proprietario')
  ), resumo AS (
    SELECT c.codigo,c.owner_id IS NOT NULL AS com_principal,c.participantes,c.principais,c.outros_cadastros,
      ARRAY(SELECT f.codigo FROM fichas f WHERE f.id<>c.id AND f.owner_id=c.owner_id ORDER BY f.codigo) AS mesmo_principal,
      ARRAY(SELECT f.codigo FROM fichas f WHERE f.id<>c.id AND f.owner_id=ANY(c.partes)
        AND f.owner_id IS DISTINCT FROM c.owner_id ORDER BY f.codigo) AS principal_em_outra,
      (SELECT count(*) FROM public.owner_portal_invitations i WHERE (i.implementation_id=c.id
        OR i.owner_id=c.owner_id OR i.owner_id=ANY(c.partes)) AND i.used_at IS NULL AND i.revoked_at IS NULL
        AND i.expires_at>a.instante) AS convites_em_prazo,
      (SELECT count(*) FROM public.owner_workspace_links l WHERE l.implementation_id=c.id
        AND l.revoked_at IS NULL AND l.expires_at>a.instante) AS relatorios_em_prazo,
      (SELECT count(*) FROM public.owner_portal_accounts t WHERE t.owner_id=c.owner_id
        OR t.owner_id=ANY(c.partes)) AS contas
    FROM conflitos c
  )
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY codigo),'[]'::jsonb) FROM resumo r
) END AS conflitos
FROM (
  SELECT statement_timestamp() AS instante, NOT pg_is_in_recovery() AND count(*)=5 AND
    bool_and((c.relkind='r' AND has_schema_privilege(c.relnamespace,'USAGE')
      AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) IS TRUE) AS primario_integral
  FROM unnest(ARRAY['public.implementation_owners','public.implementation_projects',
    'public.owner_workspace_links','public.owner_portal_accounts','public.owner_portal_invitations']) alvo(rel)
  LEFT JOIN pg_class c ON c.oid=to_regclass(alvo.rel)
) a;
