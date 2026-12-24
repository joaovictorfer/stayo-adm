-- P1 · Somente SELECT. Conferir Stayo Adm 696b2125-0bf9-4538-8458-05d88fc5e8a2 na plataforma.
-- Só interpretar com primario_e_leitura_integral=true. Complementar com S2 da #51 para o cotejo por reserva.
-- 15 = VE-D306, 23 = RV-A206, 24 = RV-A106. 07 é sentinela. Não autoriza gravação ou acesso.
-- Documento: só igualdade interna de 11/14 dígitos, sem validar autenticidade. Aprovação de cadastro,
-- conferência, anexo e confirmação comercial não provam propriedade ou contrato assinado (journey-states.ts).
-- Job = filtro da main 9a13ecfe, não comprova processamento HTTP. Marcadores C1 não atestam ativação.
SELECT * FROM (
WITH alvo(codigo,local_id,oficial) AS (VALUES
 ('IMP-00015','e5c7fbb5-fc64-447a-b2af-01817517c57b'::uuid,'828b38a7-9250-48f5-9633-6f11b4183015'::uuid),
 ('IMP-00023','aa6bcfe3-daff-48a8-b5da-7968fcb68e50','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'),
 ('IMP-00024',NULL,'179ea1e1-2512-497b-9d3e-05c4c4c15cd8')
), acesso AS (
 SELECT NOT pg_is_in_recovery() AND bool_and((c.relkind IN ('r','p')
    AND has_schema_privilege(c.relnamespace,'USAGE') AND has_table_privilege(c.oid,'SELECT')
    AND NOT row_security_active(c.oid)) IS TRUE) AS ok
 FROM unnest(ARRAY['cron.job','public.implementation_projects','public.owner_records',
 'public.implementation_owners','public.owner_onboarding_people','public.owner_onboarding_profiles',
 'public.owner_intake_submissions','public.owner_proposal_confirmations','public.attachments',
 'public.implementation_field_confirmations','public.owner_portal_accounts','public.owner_portal_invitations',
 'public.owner_workspace_links','public.payout_reservations','public.payout_reservation_adjustments',
 'public.op_tasks','public.op_task_team','public.op_task_checklist','public.op_expenses',
 'public.op_reservation_preparation','public.payout_payment_requests','public.payout_transfers',
 'public.property_expenses','public.stayo_charges']) n(rel)
 LEFT JOIN pg_class c ON c.oid=to_regclass(n.rel)
), projetos AS (
 SELECT id,code,owner_id,core_owner_id,core_property_id,status,operational_status,
   (operational_status='operacao' AND core_property_id IS NOT NULL) IS TRUE AS job
 FROM public.implementation_projects
), ag AS (
 SELECT active, schedule='*/15 * * * *' AS cada15,command ILIKE '%/jobs/sync-reservations%' AS rota
 FROM cron.job WHERE jobname='sync-upcoming-reservations' OR command ILIKE '%/jobs/sync-reservations%'
), tg AS (
 SELECT t.tgname,t.tgrelid,t.tgfoid,t.tgenabled IN ('O','A') AS ligado,
   encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') AS corpo
 FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid
 WHERE NOT t.tgisinternal AND (t.tgname IN ('implementation_require_app_link_for_active',
 'op_reservation_routine_ins','op_reservation_routine_del') OR f.pronamespace=to_regnamespace('c1'))
), geral AS (
 SELECT statement_timestamp() AS instante, ok AS primario_e_leitura_integral, pg_is_in_recovery() AS replica,
 (SELECT count(*) FROM ag) AS agendamentos,
 (SELECT count(*) FROM ag WHERE active AND rota) AS ativos_rota,
 (SELECT count(*) FROM ag WHERE active AND rota AND cada15) AS ativos_15min,
 (SELECT count(*) FROM projetos WHERE job) AS elegiveis,
 (SELECT count(*) FROM projetos WHERE code='IMP-00007' AND status='prospect'
   AND operational_status='nao_classificado' AND NOT job AND core_property_id IS NOT NULL
   AND core_property_id NOT IN (SELECT oficial FROM alvo))=1 AS imp07_fora,
 (SELECT count(*) FROM projetos p WHERE EXISTS (SELECT FROM alvo a WHERE
   (p.core_property_id=a.oficial OR p.id=a.local_id) AND p.code NOT IN (SELECT codigo FROM alvo))) AS extras,
 (SELECT count(*) FROM (SELECT core_owner_id FROM public.owner_records WHERE core_owner_id IS NOT NULL
   GROUP BY core_owner_id HAVING count(*)>1) d) AS titulares_duplicados,
 to_regclass('public.owner_records_core_owner_v1_unique') IS NULL AS nome_indice_livre,
 EXISTS(SELECT FROM pg_attribute WHERE attrelid='public.owner_records'::regclass AND attname='core_owner_id'
   AND NOT attisdropped AND atttypid='uuid'::regtype) AS titular_uuid,
 EXISTS(SELECT FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND i.indkey[0]=a.attnum
   WHERE i.indrelid='public.implementation_projects'::regclass AND a.attname='core_property_id'
   AND i.indisunique AND i.indisvalid AND i.indisready AND i.indimmediate AND i.indnkeyatts=1
   AND (i.indpred IS NULL OR pg_get_expr(i.indpred,i.indrelid)='(core_property_id IS NOT NULL)')) AS indice_imovel,
 (SELECT count(*) FROM tg WHERE tgrelid='public.implementation_projects'::regclass AND ligado
   AND tgname='implementation_require_app_link_for_active'
   AND tgfoid=to_regprocedure('public.implementation_require_app_link_for_active()')
   AND corpo='dab309623a6fe6e480ffe96e3d8750db545f16a9b6f013c0dbe8c9ef8fa7dfe9')=1 AS trigger_0082,
 (SELECT count(*) FROM tg WHERE tgrelid='public.payout_reservations'::regclass AND ligado
   AND tgname IN ('op_reservation_routine_ins','op_reservation_routine_del')
   AND tgfoid=to_regprocedure('public.op_reservation_routine_sync()')
   AND corpo='a67001960c4f76ddbff0bb61db7635556f8166e7db7f7044f77c15de1eda6762') AS triggers_0109_de_2,
 to_regnamespace('c1') IS NOT NULL AS c1_schema,
 to_regprocedure('public.c1_review_scope()') IS NOT NULL AS c1_rpc,
 (SELECT count(*) FROM tg WHERE ligado AND tgfoid=to_regprocedure('c1.write_guard()')) AS c1_guardas_de_96,
 to_regclass('public.contracts') IS NOT NULL AS tabela_contracts
 FROM acesso
), ficha AS (
 SELECT a.codigo,p.id,p.owner_id,p.status,p.operational_status,p.job,
   count(p.id) OVER(PARTITION BY a.codigo) AS fichas,
   CASE WHEN a.local_id IS NOT NULL THEN p.id=a.local_id END AS id_ok,
   CASE WHEN p.id IS NULL THEN 'ausente' WHEN p.core_property_id IS NULL THEN 'sem-vinculo'
     WHEN p.core_property_id=a.oficial THEN 'correto'
     WHEN a.codigo IN ('IMP-00015','IMP-00023') AND d.codigo IN ('IMP-00015','IMP-00023')
       THEN 'invertido' ELSE 'outro' END AS destino,
   o.lifecycle_status AS cadastro,
   p.core_owner_id IS NOT NULL AS titular_ficha, o.core_owner_id IS NOT NULL AS titular_cadastro,
   p.core_owner_id=o.core_owner_id AS titulares_iguais,
   regexp_replace(o.document,'[^0-9]','','g') AS doc
 FROM alvo a LEFT JOIN projetos p ON p.code=a.codigo LEFT JOIN alvo d ON d.oficial=p.core_property_id
 LEFT JOIN public.owner_records o ON o.id=p.owner_id
), detalhe AS (
 SELECT p.codigo,p.fichas,p.id_ok,p.destino,p.status,p.operational_status,p.job,p.cadastro,
   p.titular_ficha,p.titular_cadastro,p.titulares_iguais,
   (SELECT count(*) FROM projetos WHERE owner_id=p.owner_id AND id<>p.id) AS outras_fichas,
   (SELECT count(*) FROM public.implementation_owners WHERE implementation_id=p.id) AS participantes,
   (SELECT count(*) FROM public.implementation_owners WHERE implementation_id=p.id
     AND role='proprietario' AND owner_id=p.owner_id) AS principal_confere,
   (SELECT count(*) FROM public.implementation_owners WHERE implementation_id=p.id
     AND role='coproprietario') AS coproprietarios,
   coalesce(length(p.doc) IN (11,14),false) AS documento_local,
   (SELECT count(*) FROM public.owner_records WHERE length(p.doc) IN (11,14)
     AND regexp_replace(document,'[^0-9]','','g')=p.doc AND id<>p.owner_id) AS outros_com_mesmo_doc,
   (SELECT count(*) FROM public.owner_onboarding_profiles WHERE implementation_id=p.id
     AND submitted_at IS NOT NULL) AS cadastro_enviado,
   (SELECT count(*) FROM public.owner_onboarding_people WHERE implementation_id=p.id) AS pessoas_cadastro,
   (SELECT count(*) FROM public.owner_onboarding_people WHERE implementation_id=p.id AND position=0
     AND role='proprietario' AND length(p.doc) IN (11,14)
     AND regexp_replace(document,'[^0-9]','','g')=p.doc) AS doc_principal_igual,
   (SELECT count(*) FROM public.implementation_field_confirmations WHERE implementation_id=p.id
     AND field_key='div:p0:document' AND state='reviewed_by_stayo') AS revisoes_divergencia_doc,
   (SELECT count(*) FROM public.owner_intake_submissions WHERE implementation_id=p.id AND status='approved'
     AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL) AS intake_aprovado,
   (SELECT count(*) FROM public.owner_proposal_confirmations WHERE implementation_id=p.id
     AND result='confirmed') AS confirmacoes_comerciais,
   (SELECT count(*) FROM public.attachments WHERE implementation_id=p.id AND owner_id=p.owner_id) AS anexos,
   (SELECT count(*) FROM public.owner_portal_accounts WHERE owner_id=p.owner_id OR owner_id IN
     (SELECT owner_id FROM public.implementation_owners WHERE implementation_id=p.id)) AS contas,
   (SELECT count(*) FROM public.owner_portal_invitations WHERE implementation_id=p.id) AS convites,
   (SELECT count(*) FROM public.owner_workspace_links WHERE implementation_id=p.id) AS relatorios,
   (SELECT count(*) FROM public.owner_workspace_links WHERE implementation_id=p.id
     AND revoked_at IS NULL AND expires_at>statement_timestamp()) AS relatorios_vigentes,
   (SELECT count(*) FROM public.stayo_charges WHERE implementation_id=p.id) AS cobrancas_diretas,
   (SELECT count(*) FROM public.payout_reservations WHERE implementation_id=p.id) AS reservas,
   (SELECT count(*) FROM public.payout_reservations WHERE implementation_id=p.id AND
     (central_reservation_id IS NULL OR cardinality(manual_amounts)>0)) AS locais_ou_manuais,
   (SELECT count(*) FROM public.payout_reservation_adjustments WHERE implementation_id=p.id) AS ajustes,
   (SELECT count(*) FROM public.op_reservation_preparation WHERE reservation_id IN
     (SELECT id FROM public.payout_reservations WHERE implementation_id=p.id)) AS preparacoes,
   t.*,
   (SELECT count(*) FROM public.op_expenses WHERE implementation_id=p.id) AS despesas_operacao,
   (SELECT count(*) FROM public.property_expenses WHERE implementation_id=p.id) AS despesas,
   (SELECT count(*) FROM public.property_expenses WHERE implementation_id=p.id AND charged_to_owner) AS despesas_titular,
   (SELECT count(*) FROM public.payout_payment_requests WHERE implementation_id=p.id) AS pedidos,
   (SELECT count(*) FROM public.payout_payment_requests WHERE implementation_id=p.id AND receipt_path IS NOT NULL) AS refs_arquivo,
   (SELECT count(*) FROM public.payout_transfers WHERE implementation_id=p.id) AS baixas
 FROM ficha p CROSS JOIN LATERAL (
   SELECT count(*) AS tarefas,count(*) FILTER(WHERE kind='limpeza' AND status='pendente') AS limpezas_pendentes,
     count(*) FILTER(WHERE status<>'pendente' OR started_at IS NOT NULL OR completed_at IS NOT NULL
       OR cleaning_date_override OR checklist_template_id IS NOT NULL OR responsible_name IS NOT NULL) AS tarefas_com_marcadores,
     coalesce(sum((SELECT count(*) FROM public.op_task_team WHERE task_id=x.id)),0) AS equipe,
     coalesce(sum((SELECT count(*) FROM public.op_task_checklist WHERE task_id=x.id)),0) AS checklist,
     coalesce(sum((SELECT count(*) FROM public.op_expenses WHERE task_id=x.id)),0) AS despesas_tarefa
   FROM public.op_tasks x WHERE x.implementation_id=p.id
 ) t
)
SELECT CASE WHEN a.ok THEN to_jsonb(g) ELSE jsonb_build_object(
  'primario_e_leitura_integral',false,'replica',g.replica,'instante',g.instante) END AS geral,
  (SELECT to_jsonb(d)-'codigo' FROM detalhe d WHERE a.ok AND codigo='IMP-00015') AS imp15,
  (SELECT to_jsonb(d)-'codigo' FROM detalhe d WHERE a.ok AND codigo='IMP-00023') AS imp23,
  (SELECT to_jsonb(d)-'codigo' FROM detalhe d WHERE a.ok AND codigo='IMP-00024') AS imp24
FROM geral g CROSS JOIN acesso a
) resumo;
