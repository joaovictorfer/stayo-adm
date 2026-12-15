-- Admin main e1018490. Diagnóstico somente leitura. Confirmar o projeto e o catálogo antes das demais consultas.
-- Usar contexto autorizado com visibilidade integral. Zero sob RLS pode significar linhas ocultas.
-- Nenhum resultado contém identificador de pessoa, credencial, conteúdo ou valor financeiro.
-- A. Catálogo. Conferir permissões efetivas e comparar definições das políticas/RPCs com o GitHub em separado.
WITH requested(name) AS (
  VALUES ('implementation_projects'),('implementation_owners'),('owner_records'),
         ('owner_portal_accounts'),('owner_portal_invitations'),('owner_portal_invitation_secrets'),
         ('owner_workspace_links'),('portal_visibility_releases'),('implementation_property_details'),
         ('owner_intake_links'),('proposal_share_links'),('proposals'),('audit_logs'),('admin_profiles'),
         ('owner_proposal_confirmations'),('payout_reservations'),('implementation_timeline_steps'),
         ('implementation_timeline_updates'),('implementation_inspections'),('property_history_cases'),('property_history_events')
)
SELECT r.name AS relation, c.oid IS NOT NULL AS present, c.relrowsecurity AS rls,
       (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid=c.oid) AS policies,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_read,
       has_table_privilege('authenticated',c.oid,'SELECT') AS auth_read,
       has_table_privilege('authenticated',c.oid,'INSERT') AS auth_insert,
       has_table_privilege('authenticated',c.oid,'UPDATE') AS auth_update,
       has_table_privilege('authenticated',c.oid,'DELETE') AS auth_delete
FROM requested r LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('public.'||r.name)
ORDER BY 1;

WITH requested(name) AS (
  VALUES ('owner_can_access_implementation'),('owner_account_link'),('owner_workspace_resolve'),
         ('owner_workspace_for_account'),('owner_workspace_guest_document'),('admin_publish_owner_workspace'),
         ('admin_revoke_owner_workspace'),('owner_property_details_resolve_by_token'),
         ('owner_property_details_save_by_token'),('admin_hide_portal_block'),('admin_release_portal_block'),
         ('owner_journey_resolve_proposal'),('owner_journey_accept_proposal'),('proposal_public_link_status')
)
SELECT r.name AS routine, p.oid IS NOT NULL AS present, oidvectortypes(p.proargtypes) AS args,
       p.prosecdef AS security_definer, has_function_privilege('anon',p.oid,'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_exec
FROM requested r LEFT JOIN pg_catalog.pg_proc p ON p.proname=r.name AND p.pronamespace='public'::regnamespace
ORDER BY 1,3;

-- B. Escopo. Exigir matches=1. Para a ficha sem vínculo, core_matches=0 é esperado. Verificar IDs em admin-matriz.
-- Conta de proprietário = registro associado. Não comprova login, sessão, autorização do Core ou uso real.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
properties(label, core_id) AS (
  VALUES ('RV-A106', '179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid),
         ('RV-A206', '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid),
         ('VE-D306', '828b38a7-9250-48f5-9633-6f11b4183015'::uuid)
), scope AS (
  SELECT v.code, count(i.id) AS matches,
         CASE WHEN count(i.id)=1 THEN min(i.id::text)::uuid END AS id
  FROM pilot v LEFT JOIN public.implementation_projects i ON i.code=v.code
  GROUP BY v.code
), projects AS (
  SELECT s.code, s.matches, i.id, i.owner_id, i.core_owner_id, i.status, p.label,
         (SELECT count(*) FROM public.implementation_projects j WHERE j.core_property_id=p.core_id) AS core_matches
  FROM scope s LEFT JOIN public.implementation_projects i ON i.id=s.id
  LEFT JOIN properties p ON p.core_id=i.core_property_id
),
rights AS (
  SELECT id AS implementation_id, owner_id, true AS direct, false AS party
  FROM public.implementation_projects WHERE owner_id IS NOT NULL
  UNION ALL
  SELECT implementation_id, owner_id, false, true FROM public.implementation_owners
), members AS (
  SELECT implementation_id, owner_id, bool_or(direct) AS direct, bool_or(party) AS party
  FROM rights GROUP BY implementation_id, owner_id
), active AS (
  SELECT l.implementation_id, l.owner_id, count(*) AS publications
  FROM public.owner_workspace_links l
  JOIN public.implementation_projects i ON i.id=l.implementation_id AND i.owner_id=l.owner_id
  WHERE l.expires_at>now() AND l.revoked_at IS NULL
  GROUP BY l.implementation_id, l.owner_id
)
SELECT p.code,p.label,p.matches,p.core_matches,
       p.owner_id IS NOT NULL AS has_holder,p.core_owner_id IS NOT NULL AS has_core_holder,
       p.status='ativo' AND p.label IS NOT NULL AND p.core_owner_id IS NOT NULL AS has_operational_ui_keys,
       count(m.owner_id) AS distinct_parties,
       count(m.owner_id) FILTER (WHERE EXISTS (
         SELECT 1 FROM members x WHERE x.owner_id=m.owner_id AND x.implementation_id<>p.id
       )) AS parties_in_other_projects,
       count(a.id) FILTER (WHERE m.direct) AS direct_accounts,
       count(a.id) FILTER (WHERE m.party AND NOT m.direct) AS additional_accounts,
       count(a.id) FILTER (WHERE a.role='representante_legal') AS representative_accounts,
       count(a.id) FILTER (WHERE ad.active) AS also_admin_profiles,
       coalesce(w.publications,0) AS relationally_valid_links,
       count(a.id) FILTER (WHERE w.publications>0 AND a.role IN ('titular','coproprietario')) AS workspace_accounts,
       count(a.id) FILTER (WHERE w.publications>0 AND a.role IN ('titular','coproprietario') AND NOT m.direct) AS workspace_accounts_via_other_party
FROM projects p LEFT JOIN members m ON m.implementation_id=p.id
LEFT JOIN public.owner_portal_accounts a ON a.owner_id=m.owner_id
LEFT JOIN public.admin_profiles ad ON ad.id=a.id
LEFT JOIN active w ON w.implementation_id=p.id
GROUP BY p.code,p.label,p.matches,p.core_matches,p.owner_id,p.core_owner_id,p.status,w.publications
ORDER BY p.code;

-- C. Visibilidade cruzada. Inclui a diagonal como referência e agrega os demais imóveis em "fora_do_piloto".
-- Sobreposição pode ser legítima. Conferir a titularidade e o papel por imóvel no Core em separado.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
properties(label, core_id) AS (
  VALUES ('RV-A106', '179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid),
         ('RV-A206', '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid),
         ('VE-D306', '828b38a7-9250-48f5-9633-6f11b4183015'::uuid)
), scope AS (
  SELECT v.code, count(i.id) AS matches,
         CASE WHEN count(i.id)=1 THEN min(i.id::text)::uuid END AS id
  FROM pilot v LEFT JOIN public.implementation_projects i ON i.code=v.code
  GROUP BY v.code
), projects AS (
  SELECT s.code, s.matches, i.id, i.owner_id, i.core_owner_id, i.status, p.label,
         (SELECT count(*) FROM public.implementation_projects j WHERE j.core_property_id=p.core_id) AS core_matches
  FROM scope s LEFT JOIN public.implementation_projects i ON i.id=s.id
  LEFT JOIN properties p ON p.core_id=i.core_property_id
),
rights AS (
  SELECT id AS implementation_id, owner_id, true AS direct, false AS party
  FROM public.implementation_projects WHERE owner_id IS NOT NULL
  UNION ALL
  SELECT implementation_id, owner_id, false, true FROM public.implementation_owners
), members AS (
  SELECT implementation_id, owner_id, bool_or(direct) AS direct, bool_or(party) AS party
  FROM rights GROUP BY implementation_id, owner_id
), active AS (
  SELECT l.implementation_id, l.owner_id, count(*) AS publications
  FROM public.owner_workspace_links l
  JOIN public.implementation_projects i ON i.id=l.implementation_id AND i.owner_id=l.owner_id
  WHERE l.expires_at>now() AND l.revoked_at IS NULL
  GROUP BY l.implementation_id, l.owner_id
),
paths AS (
  SELECT p.code AS source_code, coalesce(q.code,'fora_do_piloto') AS target_code,
         a.id AS account_id,a.role,d.implementation_id,d.direct,w.publications
  FROM projects p JOIN members m ON m.implementation_id=p.id
  JOIN public.owner_portal_accounts a ON a.owner_id=m.owner_id
  JOIN members d ON d.owner_id=m.owner_id
  JOIN public.implementation_projects i ON i.id=d.implementation_id
  LEFT JOIN projects q ON q.id=d.implementation_id
  LEFT JOIN active w ON w.implementation_id=d.implementation_id
), targets AS (
  SELECT code FROM pilot UNION ALL SELECT 'fora_do_piloto'
)
SELECT v.code AS origin,t.code AS destination,
       count(DISTINCT x.account_id) AS shared_accounts,
       count(DISTINCT x.implementation_id) AS reachable_projects,
       count(DISTINCT x.account_id) FILTER (WHERE NOT x.direct) AS reached_via_party,
       count(DISTINCT x.account_id) FILTER (WHERE x.publications>0 AND x.role IN ('titular','coproprietario')) AS accounts_with_snapshot,
       count(DISTINCT x.implementation_id) FILTER (WHERE x.publications>0 AND x.role IN ('titular','coproprietario') AND NOT x.direct) AS snapshots_via_nonholder
FROM pilot v CROSS JOIN targets t
LEFT JOIN paths x ON x.source_code=v.code AND x.target_code=t.code
GROUP BY v.code,t.code ORDER BY 1,2;

-- D. Convites. used_at não é revogação universal. last_access_at é sinal parcial de uso.
-- Se houver convite vigente divergente, revisar antes de conceder/alterar vínculos.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
inv AS (
  SELECT p.code,p.owner_id AS current_holder,i.id,i.owner_id,i.used_at,i.last_access_at,i.revoked_at,i.expires_at,
         i.revoked_at IS NULL AND i.expires_at>=now() AS valid
  FROM projects p LEFT JOIN public.owner_portal_invitations i ON i.implementation_id=p.id
)
SELECT i.code,count(i.id) AS invitations,
       count(*) FILTER (WHERE valid) AS unrevoked_in_window,
       count(*) FILTER (WHERE valid AND i.used_at IS NULL) AS unused_in_window,
       count(*) FILTER (WHERE valid AND i.used_at IS NOT NULL) AS used_in_window,
       count(*) FILTER (WHERE valid AND i.owner_id IS NULL) AS missing_holder,
       count(*) FILTER (WHERE valid AND i.owner_id=i.current_holder AND EXISTS (
         SELECT 1 FROM public.owner_portal_accounts a WHERE i.owner_id=a.owner_id
       )) AS with_current_holder_account,
       count(*) FILTER (WHERE valid AND i.owner_id IS NOT NULL AND i.owner_id IS DISTINCT FROM i.current_holder) AS mismatched_holder,
       count(*) FILTER (WHERE i.revoked_at IS NOT NULL) AS revoked,
       count(*) FILTER (WHERE i.revoked_at IS NULL AND i.expires_at<now()) AS expired,
       count(i.last_access_at) AS access_marked,
       count(i.used_at) AS use_marked,
       count(*) FILTER (WHERE valid AND EXISTS (
         SELECT 1 FROM public.owner_portal_invitation_secrets s WHERE s.invitation_id=i.id
       )) AS retained_for_team,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.owner_proposal_confirmations c WHERE c.invitation_id=i.id
       )) AS with_commercial_confirmation
FROM inv i GROUP BY i.code ORDER BY 1;

-- E. Histórico de publicação por ficha. O estado vigente reproduz a condição relacional do resolvedor.
-- Sem comprovação de posse, abertura ou sucesso na validação do JSON no servidor.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
links AS (
  SELECT p.code,p.id AS project_id,l.id AS link_id,l.snapshot,
         CASE WHEN l.revoked_at IS NOT NULL THEN 'revogado'
              WHEN l.expires_at<=now() THEN 'expirado'
              WHEN p.owner_id IS DISTINCT FROM l.owner_id THEN 'titular_divergente'
              ELSE 'vigente' END AS state
  FROM projects p JOIN public.owner_workspace_links l ON l.implementation_id=p.id
)
SELECT p.code,count(l.link_id) AS versions,
       count(*) FILTER (WHERE state='revogado') AS revoked,
       count(*) FILTER (WHERE state='expirado') AS expired,
       count(*) FILTER (WHERE state='titular_divergente') AS invalidated_by_holder_change,
       count(*) FILTER (WHERE state='vigente') AS active,
       count(*) FILTER (WHERE state='vigente' AND l.snapshot->>'implementationId' IS DISTINCT FROM p.id::text) AS project_mismatch,
       count(*) FILTER (WHERE state='vigente' AND l.snapshot->>'code' IS DISTINCT FROM p.code) AS code_mismatch,
       count(*) FILTER (WHERE state='vigente' AND (jsonb_typeof(l.snapshot->'months') IS DISTINCT FROM 'array'
                                              OR jsonb_typeof(l.snapshot->'history') IS DISTINCT FROM 'array')) AS invalid_structure,
       min(w.created_at)::date AS first_publication_day,max(w.created_at)::date AS last_publication_day,
       max(w.expires_at) FILTER (WHERE state='vigente') AS latest_active_expiry
FROM projects p LEFT JOIN links l ON l.project_id=p.id
LEFT JOIN public.owner_workspace_links w ON w.id=l.link_id
GROUP BY p.code ORDER BY p.code;

-- F. Verificação de isolamento dos snapshots. Só contagens de referências, sem valores, nomes ou documentos.
-- Ausência atual da reserva de origem pode refletir remoção posterior. Não é prova de erro na publicação.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
links AS (
  SELECT p.code,p.id AS project_id,l.id AS link_id,l.snapshot,
         CASE WHEN l.revoked_at IS NOT NULL THEN 'revogado'
              WHEN l.expires_at<=now() THEN 'expirado'
              WHEN p.owner_id IS DISTINCT FROM l.owner_id THEN 'titular_divergente'
              ELSE 'vigente' END AS state
  FROM projects p JOIN public.owner_workspace_links l ON l.implementation_id=p.id
),
months AS (
  SELECT l.code,l.project_id,l.state,l.link_id,m.item
  FROM links l CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(l.snapshot->'months')='array' THEN l.snapshot->'months' ELSE '[]'::jsonb END
  ) AS m(item)
), refs AS (
  SELECT m.code,m.project_id,m.state,m.link_id,
         CASE WHEN r.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (r.item->>'id')::uuid END AS ref,
         r.item ? 'guestName' AS has_guest_field,
         r.item ? 'cpfMasked' AS has_mask_field,
         r.item ?| ARRAY['guest_cpf','cpf','guestCpf','document'] AS unexpected_field
  FROM months m CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(m.item->'reservations')='array' THEN m.item->'reservations' ELSE '[]'::jsonb END
  ) AS r(item)
), versions AS (
  SELECT code,state,count(*) AS snapshots FROM links GROUP BY 1,2
)
SELECT v.code,v.state,v.snapshots,
       (SELECT count(*) FROM months m WHERE m.code=v.code AND m.state=v.state) AS published_month_entries,
       count(r.link_id) AS reservation_refs,
       count(*) FILTER (WHERE r.link_id IS NOT NULL AND r.ref IS NULL) AS malformed,
       count(*) FILTER (WHERE r.ref IS NOT NULL AND b.id IS NULL) AS missing_source,
       count(*) FILTER (WHERE b.id IS NOT NULL AND b.implementation_id IS DISTINCT FROM r.project_id) AS other_project,
       count(*) FILTER (WHERE r.has_guest_field) AS with_guest_field,
       count(*) FILTER (WHERE r.has_mask_field) AS with_mask_field,
       count(*) FILTER (WHERE r.unexpected_field) AS unexpected_fields
FROM versions v LEFT JOIN refs r ON r.code=v.code AND r.state=v.state
LEFT JOIN public.payout_reservations b ON b.id=r.ref
GROUP BY v.code,v.state,v.snapshots ORDER BY 1,2;

-- G. Vínculos do histórico. Verifica a ficha de origem, a visibilidade atual e a existência do evento.
-- Um item hoje privado pode ter sido visível quando publicado. Não inferir data ou autor da alteração.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
links AS (
  SELECT p.code,p.id AS project_id,l.id AS link_id,l.snapshot,
         CASE WHEN l.revoked_at IS NOT NULL THEN 'revogado'
              WHEN l.expires_at<=now() THEN 'expirado'
              WHEN p.owner_id IS DISTINCT FROM l.owner_id THEN 'titular_divergente'
              ELSE 'vigente' END AS state
  FROM projects p JOIN public.owner_workspace_links l ON l.implementation_id=p.id
),
history AS (
  SELECT l.code,l.project_id,l.link_id,l.state,
         CASE WHEN h.item->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (h.item->>'id')::uuid END AS ref
  FROM links l CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(l.snapshot->'history')='array' THEN l.snapshot->'history' ELSE '[]'::jsonb END
  ) AS h(item)
), origins AS (
  SELECT t.id,t.implementation_id,t.owner_visible AS visible FROM public.implementation_timeline_updates t
  UNION ALL SELECT i.id,i.implementation_id,i.owner_visible FROM public.implementation_inspections i
  UNION ALL SELECT s.id,s.implementation_id,s.done_at IS NOT NULL FROM public.implementation_timeline_steps s
  UNION ALL SELECT e.id,c.implementation_id,c.category IN ('compra','vistoria','manutencao','higienizacao')
  FROM public.property_history_events e JOIN public.property_history_cases c ON c.id=e.case_id
)
SELECT l.code,l.state,count(DISTINCT l.link_id) AS snapshots,count(h.link_id) AS history_refs,
       count(*) FILTER (WHERE h.link_id IS NOT NULL AND o.id IS NULL) AS unknown_source,
       count(*) FILTER (WHERE o.id IS NOT NULL AND o.implementation_id IS DISTINCT FROM h.project_id) AS other_project,
       count(*) FILTER (WHERE o.id IS NOT NULL AND o.visible IS NOT TRUE) AS currently_outside_projection
FROM links l LEFT JOIN history h ON h.link_id=l.link_id
LEFT JOIN origins o ON o.id=h.ref GROUP BY 1,2 ORDER BY 1,2;

-- H. Rotas paralelas. Blocos por ficha, convites comerciais e apresentação não se revogam com o workspace.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
capabilities AS (
  SELECT p.id AS project_id,'bloco' AS kind,count(*) AS total,count(*) FILTER (WHERE b.revoked_at IS NULL) AS current_count
  FROM projects p JOIN public.portal_visibility_releases b ON b.implementation_id=p.id GROUP BY p.id
  UNION ALL
  SELECT r.implementation_id,'cadastro_comercial',count(*),count(*) FILTER (WHERE r.revoked_at IS NULL AND r.expires_at>now())
  FROM public.owner_intake_links r JOIN projects p ON p.id=r.implementation_id GROUP BY 1
  UNION ALL
  SELECT s.implementation_id,'apresentacao',count(*),
         count(*) FILTER (WHERE s.revoked_at IS NULL AND s.expires_at>=now()
                            AND q.implementation_id=s.implementation_id AND q.snapshot IS NOT NULL
                            AND q.status IN ('published','accepted','superseded'))
  FROM public.proposal_share_links s JOIN projects p ON p.id=s.implementation_id
  LEFT JOIN public.proposals q ON q.id=s.proposal_id
  WHERE s.link_type='presentation' GROUP BY 1
)
SELECT p.code,k.kind,coalesce(c.total,0) AS recorded,coalesce(c.current_count,0) AS candidates
FROM projects p CROSS JOIN (VALUES ('bloco'),('cadastro_comercial'),('apresentacao')) k(kind)
LEFT JOIN capabilities c ON c.project_id=p.id AND c.kind=k.kind ORDER BY 1,2;

-- I. Auditoria. A republicação revoga os links anteriores sem gravar um evento de revogação por link.
-- O evento de revogação manual registra a tentativa. A consulta de documento não equivale à abertura da página.
-- As RPCs de leitura geral da main não registram visitas. Nunca interpretar zero como ausência de uso.
WITH pilot(code) AS (VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')),
projects AS (
  SELECT p.code, i.id, i.owner_id FROM pilot p JOIN public.implementation_projects i ON i.code=p.code
),
events AS (
  SELECT p.code,a.event,a.created_at
  FROM projects p JOIN public.audit_logs a ON a.entity_id::text=p.id::text AND a.entity_type='implementation'
  WHERE a.event IN ('owner_workspace.published','portal.invitation_created','portal.invitation_revoked',
                    'portal.block_released','portal.block_hidden')
  UNION ALL
  SELECT p.code,a.event,a.created_at FROM projects p JOIN public.owner_workspace_links l ON l.implementation_id=p.id
  JOIN public.audit_logs a ON a.entity_id::text=l.id::text AND a.entity_type='owner_workspace_link'
  WHERE a.event='owner_workspace.revoked'
  UNION ALL
  SELECT p.code,a.event,a.created_at FROM projects p JOIN public.audit_logs a ON a.metadata->>'implementationId'=p.id::text
  WHERE a.event IN ('owner_workspace.guest_document_read','owner_proposal_confirmed')
)
SELECT p.code,e.event,count(e.event) AS records,min(e.created_at)::date AS first_day,max(e.created_at)::date AS last_day
FROM projects p LEFT JOIN events e ON e.code=p.code
GROUP BY 1,2 ORDER BY 1,2;
