-- Diagnóstico somente leitura. Confirmar nomes e permissões no catálogo do Admin antes do uso.
-- Nenhum valor de metadata, nome, documento, ator, convite, contato ou identificador de proprietário sai da consulta.
WITH lote(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015'))
SELECT l.code, p.id IS NOT NULL AS ficha_encontrada, p.created_at, p.updated_at,
       p.core_property_id IS NOT NULL AS possui_vinculo,
       a.eventos_vinculo, a.primeiro_evento, a.ultimo_evento,
       a.atores_presentes, a.auditoria_so_com_contagem,
       a.eventos_com_ref_imovel, a.eventos_com_ref_igual_a_atual,
       a.eventos_ativacao, a.ultima_ativacao, a.pedidos_conversao,
       s.origem_especifica, s.ultima_alteracao_unidade_ou_torre,
       (s.ultima_alteracao_unidade_ou_torre > a.ultimo_evento) AS cadastro_alterado_apos_ultimo_evento
FROM lote l
LEFT JOIN public.implementation_projects p ON p.code = l.code
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE event='core.property_linked') AS eventos_vinculo,
           min(created_at) FILTER (WHERE event='core.property_linked') AS primeiro_evento,
           max(created_at) FILTER (WHERE event='core.property_linked') AS ultimo_evento,
           count(actor_id) FILTER (WHERE event='core.property_linked') AS atores_presentes,
           count(*) FILTER (WHERE event='core.property_linked' AND metadata ? 'differences'
             AND (metadata - 'differences')='{}'::jsonb) AS auditoria_so_com_contagem,
           count(*) FILTER (WHERE event='core.property_linked'
             AND metadata ?| ARRAY['core_property_id','corePropertyId','property_id','propertyId']) AS eventos_com_ref_imovel,
           count(*) FILTER (WHERE event='core.property_linked' AND p.core_property_id::text IN
             (metadata->>'core_property_id',metadata->>'corePropertyId',metadata->>'property_id',metadata->>'propertyId')) AS eventos_com_ref_igual_a_atual,
           count(*) FILTER (WHERE event='implementation.status_changed' AND metadata->>'to'='ativo') AS eventos_ativacao,
           max(created_at) FILTER (WHERE event='implementation.status_changed' AND metadata->>'to'='ativo') AS ultima_ativacao,
           count(*) FILTER (WHERE event='core_conversion.requested') AS pedidos_conversao
    FROM public.audit_logs
    WHERE entity_type='implementation' AND entity_id::text=p.id::text
      AND event IN ('core.property_linked','implementation.status_changed','core_conversion.requested')
) a
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE field IN ('core_property_id','corePropertyId')) AS origem_especifica,
           max(updated_at) FILTER (WHERE field IN ('unit','tower','condominium_name')) AS ultima_alteracao_unidade_ou_torre
    FROM public.implementation_field_sources WHERE implementation_id=p.id
) s
ORDER BY l.code;

-- Conferir os grants efetivos, a proteção declarada no índice e o estado dos triggers sem expor corpos de funções.
SELECT rolname,
       has_column_privilege(rolname, 'public.implementation_projects', 'core_property_id', 'UPDATE') AS pode_editar_coluna,
       has_column_privilege(rolname, 'public.implementation_projects', 'core_property_id', 'INSERT') AS pode_inserir_coluna,
       c.relrowsecurity AS rls, c.relforcerowsecurity AS forca_rls,
       EXISTS (SELECT 1 FROM pg_index i JOIN pg_class k ON k.oid=i.indexrelid
               WHERE i.indrelid=c.oid AND k.relname='implementation_projects_core_property_unique'
                 AND i.indisvalid AND i.indisready AND i.indisunique AND i.indimmediate
                 AND i.indnkeyatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='core_property_id'
                 AND lower(regexp_replace(pg_get_expr(i.indpred,i.indrelid),'[()[:space:]]','','g'))='core_property_idisnotnull') AS indice_0082_compativel,
       (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal
           AND t.tgname='implementation_require_app_link_for_active' AND t.tgenabled IN ('O','A')) AS trigger_0082_ativo,
       (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal
           AND t.tgname='implementation_projects_set_updated_at' AND t.tgenabled IN ('O','A')) AS trigger_versao_ativo,
       (SELECT count(*) FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid
           WHERE t.tgrelid=c.oid AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')
             AND f.prosrc ILIKE '%core_property_id%') AS triggers_que_mencionam_vinculo
FROM pg_roles CROSS JOIN pg_class c
WHERE rolname IN ('anon','authenticated','service_role') AND c.oid='public.implementation_projects'::regclass
ORDER BY rolname;

-- Indícios por família de evento. Não retorna a descrição, a identidade do ator ou o payload.
-- A ausência de log não exclui gravação direta, exportação, envio ou job fora do Admin.
WITH targets AS (
 SELECT id,code FROM public.implementation_projects WHERE code IN ('IMP-00015','IMP-00023','IMP-00024')
), scoped AS (
 SELECT t.code,a.created_at,CASE
   WHEN a.event ~* 'export|download|pdf' THEN 'exportacao'
   WHEN a.event ~* 'sent|send|share|envi' THEN 'comunicacao'
   WHEN a.event ~* 'sync|import' THEN 'sincronizacao'
   WHEN a.event ~* 'payout|transfer|payment' THEN 'financeiro'
   WHEN a.event ~* 'property_link|core_conversion' THEN 'vinculo'
   WHEN a.event ~* 'publish|publica' THEN 'publicacao'
   ELSE 'outro' END AS family
 FROM targets t JOIN public.audit_logs a ON
       (a.entity_type='implementation' AND a.entity_id::text=t.id::text)
    OR a.metadata->>'implementationId'=t.id::text OR a.metadata->>'implementation_id'=t.id::text
    OR EXISTS (SELECT 1 FROM public.owner_workspace_links l WHERE l.implementation_id=t.id
               AND a.entity_type='owner_workspace_link' AND a.entity_id::text=l.id::text)
)
SELECT code,family,to_char(created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS event_month,
       count(*) AS traces,min(created_at) AS earliest,max(created_at) AS latest
FROM scoped GROUP BY 1,2,3 ORDER BY 1,2,3;
