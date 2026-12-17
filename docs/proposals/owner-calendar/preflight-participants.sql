-- OC-Admin-02. Somente leitura. Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2.
-- Exigir primario_integral. Não abre arquivo, link ou RPC. Sem identificação pessoal.
-- "conflito" é uma retenção deste canal. Não presume que uma copropriedade seja inválida.
SELECT relogio, primario_integral, catalogo, impacto, piloto
FROM (
 WITH acesso AS (
   SELECT statement_timestamp() AS relogio, NOT pg_is_in_recovery() AND count(*)=7
     AND bool_and((c.relkind='r' AND has_schema_privilege(c.relnamespace,'USAGE')
       AND has_table_privilege(c.oid,'SELECT') AND NOT row_security_active(c.oid)) IS TRUE)
       AS primario_integral
   FROM unnest(ARRAY['public.owner_records','public.implementation_projects',
     'public.implementation_owners','public.attachments','public.owner_portal_accounts',
     'public.owner_portal_invitations','public.owner_workspace_links']) alvos(rel)
   LEFT JOIN pg_class c ON c.oid=to_regclass(alvos.rel)
 ), chaves AS (
   SELECT attname, a.attnotnull, a.atttypid::regtype::text tipo,
     EXISTS (SELECT FROM pg_constraint k JOIN pg_attribute d
       ON d.attrelid=k.confrelid AND d.attname='id' AND k.confkey=ARRAY[d.attnum]
       WHERE k.conrelid=a.attrelid AND k.conkey=ARRAY[a.attnum] AND k.contype='f'
         AND k.confrelid=CASE a.attname WHEN 'owner_id' THEN 'public.owner_records'::regclass
           WHEN 'implementation_id' THEN 'public.implementation_projects'::regclass END
         AND k.convalidated AND NOT k.condeferrable AND
          (SELECT count(DISTINCT t.tgtype) FROM pg_trigger t WHERE t.tgconstraint=k.oid
            AND t.tgrelid=a.attrelid AND t.tgisinternal AND t.tgenabled IN ('O','A')
            AND t.tgtype IN (5,17))=2) AS fk
   FROM pg_attribute a WHERE a.attrelid='public.implementation_owners'::regclass
     AND a.attname IN ('id','role','owner_id','implementation_id') AND NOT a.attisdropped
 ), legado AS (
   SELECT nome, f.prosecdef AS definer, has_function_privilege('authenticated',f.oid,'EXECUTE') AS logado,
     has_function_privilege('anon',f.oid,'EXECUTE') AS anon,
     encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')=versao AS corpo
   FROM (VALUES ('acesso','public.owner_can_access_implementation(uuid)',
         '2dab1c9228fb5c8f9361d6de6bc49d880ede2463f3211ec6fd3d523f97f60803'),
       ('relatorio','public.owner_workspace_for_account(uuid)',
         'fb06b944a046ac30e59a8d9f7434080b555f5bcceb40aee20da16b7037371580')) spec(nome,assinatura,versao)
   LEFT JOIN pg_proc f ON f.oid=to_regprocedure(assinatura)
 ), fichas AS (
   SELECT p.id,p.code,p.owner_id, (p.status='ativo' OR p.operational_status='operacao') IS TRUE AS operacional,
     (p.operational_status='operacao' AND p.core_property_id IS NOT NULL) IS TRUE AS job,
     p.code IN ('IMP-00015','IMP-00023','IMP-00024') AS piloto,
     ARRAY(SELECT DISTINCT t.ident FROM (
       SELECT p.owner_id AS ident UNION ALL SELECT o.owner_id FROM public.implementation_owners o
       WHERE o.implementation_id=p.id) t WHERE t.ident IS NOT NULL) AS envolvidos,
     o.n, o.n>1 OR o.outro AS conflito
   FROM public.implementation_projects p
   CROSS JOIN LATERAL (
     SELECT count(*) n,coalesce(bool_or(x.owner_id IS DISTINCT FROM p.owner_id
        OR x.role::text IS DISTINCT FROM 'proprietario'),false) outro
     FROM public.implementation_owners x WHERE x.implementation_id=p.id
   ) o
 ), detalhes AS (
   SELECT p.code,
     (SELECT count(*) FROM public.attachments WHERE implementation_id=p.id) AS anexos,
     (SELECT count(*) FROM public.attachments WHERE implementation_id=p.id AND
       lower(category) IN ('contract','property')) AS pistas,
     (SELECT count(*) FROM public.attachments WHERE implementation_id IS NULL AND
       owner_id=ANY(p.envolvidos)) AS sem_ficha,
     (SELECT count(*) FROM public.owner_portal_accounts WHERE owner_id=ANY(p.envolvidos)) AS contas,
     (SELECT count(*) FROM public.owner_portal_invitations WHERE (implementation_id=p.id
       OR owner_id=ANY(p.envolvidos)) AND revoked_at IS NULL AND used_at IS NULL
       AND expires_at>statement_timestamp()) AS convites_em_prazo,
     (SELECT count(*) FROM public.owner_workspace_links WHERE implementation_id=p.id
       AND revoked_at IS NULL AND expires_at>statement_timestamp()) AS relatorios_em_prazo
   FROM fichas p WHERE p.piloto
 )
 SELECT a.*,
   CASE WHEN primario_integral THEN jsonb_build_object(
     'fks_imediatas', (SELECT count(*) FROM chaves WHERE fk),
     'campos',(SELECT jsonb_object_agg(attname,concat(tipo,CASE WHEN attnotnull THEN '!' ELSE '?' END)) FROM chaves),
     'legado',(SELECT jsonb_object_agg(nome,to_jsonb(l)-'nome') FROM legado l)) END AS catalogo,
   CASE WHEN primario_integral THEN (
     SELECT jsonb_build_object('operacionais',count(*) FILTER (WHERE operacional),
       'operacionais_sem_partes',count(*) FILTER (WHERE operacional AND n=0),
       'conflitos',count(*) FILTER (WHERE operacional AND conflito),
       'conflitos_fora_piloto',count(*) FILTER (WHERE operacional AND conflito AND NOT piloto),
       'conflitos_job',count(*) FILTER (WHERE job AND conflito),
       'conflitos_com_conta',count(*) FILTER (WHERE operacional AND conflito AND EXISTS (
         SELECT FROM public.owner_portal_accounts c WHERE c.owner_id=ANY(p.envolvidos))))
     FROM fichas p) END AS impacto,
   CASE WHEN primario_integral THEN (SELECT jsonb_object_agg(code,to_jsonb(d)-'code') FROM detalhes d) END AS piloto
 FROM acesso a
) resumo;
