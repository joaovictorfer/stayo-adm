-- Proposta C1 para o Stayo Adm. Fora das trilhas automáticas. Instala INATIVA.
-- Exige autorização própria para instalação e outra para o corte. Não executar na produção.
-- Requer comparar catálogo, ACLs e corpos das RPCs 0008, 0075, 0098 e 0099 antes de promover.
-- Não conceder c1 no PostgREST. Nenhuma chave de sessão atua como chave de ativação.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path = pg_catalog, public;

CREATE SCHEMA c1;
REVOKE ALL ON SCHEMA c1 FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE c1.control (
  singleton boolean PRIMARY KEY CHECK (singleton),
  active boolean NOT NULL
);
INSERT INTO c1.control VALUES (true, false);
CREATE TABLE c1.changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  active boolean NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 160),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_by name NOT NULL DEFAULT session_user
);
-- Ações via API de Storage e provedores não participam da transação PostgreSQL.
-- Sem expiração automática. Verificar operações pendentes antes de liberar o corte.
CREATE TABLE c1.upload_leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  source_id uuid CHECK (source_id IS NOT NULL OR kind='vf'),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE c1.control ENABLE ROW LEVEL SECURITY;
ALTER TABLE c1.changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE c1.upload_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA c1 FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA c1 FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION c1.core_ids() RETURNS uuid[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['8a63f56b-9d47-4c25-809f-6bf54f0b1d9a','828b38a7-9250-48f5-9633-6f11b4183015']::uuid[]
$$;

-- União, nunca o par atual. Inclui o ID local mesmo se o vínculo mudar ou ficar nulo.
CREATE FUNCTION c1.projects() RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(
    SELECT unnest(ARRAY['aa6bcfe3-daff-48a8-b5da-7968fcb68e50','e5c7fbb5-fc64-447a-b2af-01817517c57b']::uuid[])
    UNION SELECT p.id FROM public.implementation_projects p WHERE p.core_property_id = ANY(c1.core_ids())
    ORDER BY 1
  )
$$;

CREATE FUNCTION c1.people(ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(
    SELECT owner_id FROM public.implementation_projects WHERE id=ANY(ids) AND owner_id IS NOT NULL
    UNION SELECT owner_id FROM public.implementation_owners WHERE implementation_id=ANY(ids)
  )
$$;

-- Leituras permanecem compatíveis com transações READ ONLY. Drenar leituras antigas no corte.
CREATE FUNCTION c1.is_active() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT active FROM c1.control WHERE singleton), true)
$$;

-- Todos os escritores, inclusive funções definidoras, mantêm este lock até o fim da transação.
-- O corte espera operações anteriores e bloqueia novas. Snapshots antigos falham com 40001.
CREATE FUNCTION c1.lock_active() RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE enabled boolean;
BEGIN
  SELECT active INTO STRICT enabled FROM c1.control WHERE singleton FOR SHARE;
  RETURN enabled;
END $$;

CREATE FUNCTION c1.set_active(p_active boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '3s' AS $$
DECLARE previous boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR p_active IS NULL
      OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Corte C1 exige READ COMMITTED, estado e referência da autorização' USING ERRCODE='22023';
  END IF;
  SELECT active INTO STRICT previous FROM c1.control WHERE singleton FOR UPDATE;
  IF previous = p_active THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM c1.upload_leases) THEN
    RAISE EXCEPTION 'C1 aguarda conclusão das operações externas' USING ERRCODE='55000';
  END IF;
  -- Capacidades legadas não usam as RPCs de workspace. Não prosseguir com tokens ativos.
  -- Os mesmos relacionamentos ficam protegidos por triggers durante a contenção.
  IF p_active AND EXISTS (
    SELECT 1 FROM (
      SELECT implementation_id, expires_at, revoked_at FROM public.owner_portal_invitations
      UNION ALL SELECT implementation_id, expires_at, revoked_at FROM public.owner_intake_links
      UNION ALL SELECT implementation_id, expires_at, revoked_at FROM public.proposal_share_links
      UNION ALL SELECT implementation_id, expires_at, revoked_at FROM public.implementation_field_links
      UNION ALL SELECT implementation_id, expires_at, revoked_at FROM public.implementation_survey_links
    ) l WHERE l.implementation_id = ANY(c1.projects()) AND l.revoked_at IS NULL
       AND (l.expires_at IS NULL OR l.expires_at >= now())
  ) THEN
    RAISE EXCEPTION 'C1 exige revisão das capacidades externas já existentes' USING ERRCODE='55000';
  END IF;
  -- A conta de uma pessoa com outras fichas continua funcionando. Uma pendência ou
  -- anexo disponível apenas por pessoa, sem vínculo de imóvel, exige decisão explícita.
  IF p_active AND EXISTS (
    SELECT FROM public.owner_portal_accounts a WHERE a.owner_id=ANY(c1.people(c1.projects()))
      AND (EXISTS (SELECT FROM public.owner_tasks t WHERE t.owner_id=a.owner_id AND t.implementation_id IS NULL)
        OR EXISTS (SELECT FROM public.attachments x WHERE x.owner_id=a.owner_id AND x.implementation_id IS NULL))
  ) THEN
    RAISE EXCEPTION 'C1 exige revisão de acessos sem ficha de origem' USING ERRCODE='55000';
  END IF;
  IF p_active AND EXISTS (
    SELECT FROM storage.objects o WHERE o.bucket_id='owner-attachments'
      AND EXISTS (SELECT FROM unnest(c1.people(c1.projects())) person WHERE person::text=lower(split_part(o.name,'/',1)))
      AND NOT EXISTS (SELECT FROM public.attachments a WHERE a.storage_path=o.name)
  ) THEN
    RAISE EXCEPTION 'C1 exige revisão de objetos sem metadado' USING ERRCODE='55000';
  END IF;
  UPDATE c1.control SET active=p_active WHERE singleton;
  INSERT INTO c1.changes(active,reason) VALUES (p_active,btrim(p_reason));
END $$;

-- Resolve a reserva e a tarefa a partir das tabelas. Não confia no imóvel enviado no payload.
CREATE FUNCTION c1.reservations(ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT r.id FROM public.payout_reservations r WHERE r.implementation_id=ANY(ids) ORDER BY r.id)
$$;

CREATE FUNCTION c1.tasks(ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(SELECT t.id FROM public.op_tasks t WHERE t.implementation_id=ANY(ids)
    OR t.payout_reservation_id=ANY(c1.reservations(ids)) ORDER BY t.id)
$$;

-- O servidor só recebe chaves operacionais, sem nomes, valores ou identificadores de titulares.
-- O papel de serviço é estabelecido pelo PostgREST. Não aceitar papéis vindos de user_metadata.
CREATE FUNCTION public.c1_review_scope() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  enabled boolean;
  ids uuid[] := '{}';
  reservation_scope uuid[] := '{}';
  backend boolean := current_setting('role')='service_role' OR session_user='service_role';
BEGIN
  IF NOT backend
     AND (auth.uid() IS NULL OR public.has_admin_role(
       'super_admin','admin','commercial','operations','finance','viewer') IS NOT TRUE) THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
  END IF;
  enabled := c1.is_active();
  IF enabled THEN
    ids := c1.projects();
    -- Escopo de leitura das reservas (0084). As tarefas têm matriz própria (0101).
    IF backend OR public.has_admin_role('super_admin','admin','operations','finance') IS TRUE THEN
      reservation_scope := ids;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'active',enabled, 'implementation_ids',ids,
    'core_property_ids',CASE WHEN enabled THEN c1.core_ids() ELSE '{}'::uuid[] END,
    'reservation_ids',c1.reservations(reservation_scope),
    'central_reservation_ids',ARRAY(SELECT central_reservation_id FROM public.payout_reservations
       WHERE implementation_id=ANY(reservation_scope) AND central_reservation_id IS NOT NULL ORDER BY 1),
    'task_ids',c1.tasks(ids));
END $$;
REVOKE ALL ON FUNCTION public.c1_review_scope() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_review_scope() TO authenticated, service_role;

-- Lê a origem antes de enviar dados ao Storage ou ao provedor com privilégios de serviço.
CREATE FUNCTION public.c1_begin_upload(p_kind text, p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE enabled boolean := c1.lock_active(); ids uuid[] := c1.projects(); affected boolean; lease_id uuid;
BEGIN
  IF p_kind='receipt' THEN
    SELECT r.implementation_id=ANY(ids) INTO affected FROM public.payout_payment_requests r WHERE r.id=p_id;
  ELSIF p_kind='charge' THEN
    SELECT coalesce(c.implementation_id=ANY(ids),false) INTO affected FROM public.stayo_charges c WHERE c.id=p_id;
  ELSIF p_kind='checklist' THEN
    SELECT i.task_id=ANY(c1.tasks(ids)) INTO affected FROM public.op_task_checklist i WHERE i.id=p_id;
  ELSIF p_kind IN ('project','vf') THEN
    SELECT bool_or(x.blocked) INTO affected FROM (
      SELECT p.id=ANY(ids) AS blocked FROM public.implementation_projects p WHERE p.id=p_id
      UNION ALL SELECT t.id=ANY(c1.tasks(ids)) FROM public.op_tasks t WHERE p_kind='vf' AND t.id=p_id
      UNION ALL SELECT e.implementation_id=ANY(ids) OR e.task_id=ANY(c1.tasks(ids))
        FROM public.op_expenses e WHERE p_kind='vf' AND e.id=p_id
    ) x;
  ELSE
    RAISE EXCEPTION 'Operação inválida' USING ERRCODE='22023';
  END IF;
  IF affected IS NULL AND p_kind <> 'vf' THEN
    RAISE EXCEPTION 'Origem não confirmada' USING ERRCODE='42501';
  END IF;
  IF affected IS FALSE THEN RETURN NULL; END IF;
  IF enabled THEN RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501'; END IF;
  INSERT INTO c1.upload_leases(kind,source_id) VALUES (p_kind,p_id) RETURNING id INTO lease_id;
  RETURN lease_id;
END $$;
CREATE FUNCTION public.c1_end_upload(p_lease uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  DELETE FROM c1.upload_leases WHERE id=p_lease;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operação C1 não localizada' USING ERRCODE='55000'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.c1_begin_upload(text,uuid), public.c1_end_upload(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_begin_upload(text,uuid), public.c1_end_upload(uuid) TO service_role;

-- A criação do cadastro e o vínculo pertencem à mesma transação. Conserva a autorização
-- de tabela do solicitante. A chave do Core é verificada contra a ficha sob lock.
CREATE FUNCTION public.c1_import_owner(
  p_implementation_id uuid, p_core_property_id uuid, p_core_owner_id uuid,
  p_name text, p_phone text, p_email text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  project public.implementation_projects%ROWTYPE;
  person uuid;
  created boolean := false;
  linked boolean := false;
BEGIN
  IF auth.uid() IS NULL OR public.has_admin_role('super_admin','admin') IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT project FROM public.implementation_projects WHERE id=p_implementation_id FOR UPDATE;
  IF project.id IN (SELECT jsonb_array_elements_text(public.c1_review_scope()->'implementation_ids')::uuid) THEN
    RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501';
  END IF;
  IF p_core_property_id IS NULL OR p_core_owner_id IS NULL OR project.core_property_id IS DISTINCT FROM p_core_property_id
     OR (project.core_owner_id IS NOT NULL AND project.core_owner_id<>p_core_owner_id) THEN
    RAISE EXCEPTION 'A identidade da ficha divergiu' USING ERRCODE='40001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_core_owner_id::text, 183));
  -- Subconsulta escalar aborta se encontrar duplicatas em vez de escolher um cadastro arbitrário.
  person := (SELECT id FROM public.owner_records WHERE core_owner_id=p_core_owner_id FOR UPDATE);
  IF person IS NOT NULL AND project.owner_id IS NOT NULL AND project.owner_id<>person THEN
    RAISE EXCEPTION 'Titular divergente' USING ERRCODE='40001';
  ELSIF person IS NULL AND project.owner_id IS NULL THEN
    INSERT INTO public.owner_records(name,phone,email,core_owner_id)
      VALUES (p_name,p_phone,p_email,p_core_owner_id) RETURNING id INTO STRICT person;
    created := true;
  ELSIF person IS NULL THEN
    UPDATE public.owner_records SET core_owner_id=p_core_owner_id
      WHERE id=project.owner_id AND core_owner_id IS NULL RETURNING id INTO STRICT person;
  END IF;
  IF project.owner_id IS NULL OR project.core_owner_id IS NULL THEN
    UPDATE public.implementation_projects SET owner_id=person, core_owner_id=p_core_owner_id
      WHERE id=project.id AND core_property_id=p_core_property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'A ficha mudou' USING ERRCODE='40001'; END IF;
    linked := true;
  END IF;
  RETURN jsonb_build_object('created',created,'linked',linked);
END $$;
REVOKE ALL ON FUNCTION public.c1_import_owner(uuid,uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_import_owner(uuid,uuid,uuid,text,text,text) TO authenticated;

-- Referências publicadas em outro imóvel não podem incluir reservas sob revisão.
-- Aplicar também a snapshots antigos, sem reescrevê-los ou tocar no hash do link.
CREATE FUNCTION c1.snapshot_allowed(project uuid, snapshot jsonb, publishing boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE m jsonb; item jsonb; source_project uuid; ref uuid;
BEGIN
  IF NOT c1.is_active() THEN RETURN true; END IF;
  IF project=ANY(c1.projects()) OR snapshot->>'implementationId' IS DISTINCT FROM project::text
     OR jsonb_typeof(snapshot->'months') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(snapshot->'months') LOOP
    IF jsonb_typeof(m->'reservations') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(m->'reservations') LOOP
      ref := (item->>'id')::uuid;
      SELECT implementation_id INTO source_project FROM public.payout_reservations WHERE id=ref;
      -- Um registro removido desde uma publicação anterior não muda o histórico do outro imóvel.
      IF (publishing OR FOUND) AND source_project IS DISTINCT FROM project THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  IF snapshot ? 'history' THEN
    IF jsonb_typeof(snapshot->'history') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(snapshot->'history') LOOP
      ref := (item->>'id')::uuid;
      SELECT (SELECT h.implementation_id FROM (
        SELECT id,implementation_id FROM public.implementation_timeline_updates
        UNION ALL SELECT id,implementation_id FROM public.implementation_inspections
        UNION ALL SELECT id,implementation_id FROM public.implementation_timeline_steps
        UNION ALL SELECT e.id,c.implementation_id FROM public.property_history_events e
          JOIN public.property_history_cases c ON c.id=e.case_id
      ) h WHERE h.id=ref) INTO source_project;
      IF (publishing OR source_project IS NOT NULL) AND source_project IS DISTINCT FROM project THEN RETURN false; END IF;
    END LOOP;
  END IF;
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR cardinality_violation THEN RETURN false;
END $$;

CREATE FUNCTION c1.attachment_target(project uuid,task uuid,inspection uuid,ids uuid[])
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(project=ANY(ids),false)
    OR EXISTS (SELECT FROM public.owner_tasks t WHERE t.id=task AND t.implementation_id=ANY(ids))
    OR EXISTS (SELECT FROM public.implementation_inspections i WHERE i.id=inspection AND i.implementation_id=ANY(ids))
$$;

-- Não conceder EXECUTE aos clientes. SECURITY DEFINER apenas no trigger, com caminho fixo,
-- para a RLS do chamador não transformar um registro protegido em ausência de vínculo.
CREATE FUNCTION c1.check_row(relation text, val jsonb, ids uuid[], publishing boolean) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  project uuid := (val->>'implementation_id')::uuid;
  row_id uuid := (val->>'id')::uuid;
  blocked boolean := false;
BEGIN
  IF project=ANY(ids) THEN
    blocked := true;
  ELSIF project IS NULL AND relation IN ('owner_tasks','attachments','owner_portal_invitations')
        AND (val->>'owner_id')::uuid=ANY(c1.people(ids)) THEN
    blocked := true;
  ELSIF relation='implementation_projects' THEN
    blocked := row_id=ANY(ids) OR (val->>'core_property_id')::uuid=ANY(c1.core_ids());
  ELSIF relation='owner_records' THEN
    blocked := row_id=ANY(c1.people(ids));
  ELSIF relation='payout_reservations' THEN
    blocked := EXISTS (SELECT FROM public.payout_reservations r WHERE r.implementation_id=ANY(ids)
       AND r.central_reservation_id=(val->>'central_reservation_id')::uuid);
  ELSIF relation IN ('payout_reservation_adjustments','op_reservation_preparation') THEN
    blocked := (val->>'reservation_id')::uuid=ANY(c1.reservations(ids));
  ELSIF relation='op_tasks' THEN
    blocked := (val->>'payout_reservation_id')::uuid=ANY(c1.reservations(ids));
  ELSIF relation IN ('op_task_team','op_task_checklist','op_expenses') THEN
    blocked := (val->>'task_id')::uuid=ANY(c1.tasks(ids));
  ELSIF relation='payout_payment_requests' THEN
    blocked := EXISTS (SELECT FROM public.payout_transfers t WHERE t.id=(val->>'transfer_id')::uuid
      AND t.implementation_id=ANY(ids));
  ELSIF relation='payout_transfers' THEN
    blocked := EXISTS (SELECT FROM public.payout_payment_requests r
        WHERE r.transfer_id=row_id AND r.implementation_id=ANY(ids));
  ELSIF relation='stayo_charge_payments' THEN
    blocked := EXISTS (SELECT FROM public.stayo_charges c WHERE c.id=(val->>'charge_id')::uuid
      AND c.implementation_id=ANY(ids));
  ELSIF relation='owner_workspace_links' AND publishing THEN
    blocked := NOT c1.snapshot_allowed(project,val->'snapshot',true);
  ELSIF relation='property_history_events' THEN
    blocked := EXISTS (SELECT FROM public.property_history_cases c
      WHERE c.id=(val->>'case_id')::uuid AND c.implementation_id=ANY(ids));
  ELSIF relation='attachments' THEN
    blocked := c1.attachment_target(project,(val->>'owner_task_id')::uuid,(val->>'inspection_id')::uuid,ids);
  END IF;
  IF blocked THEN
    RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501';
  END IF;
END $$;

CREATE FUNCTION c1.write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ids uuid[]; publishing boolean := false;
BEGIN
  IF c1.lock_active() THEN
    IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501'; END IF;
    ids := c1.projects();
    IF TG_TABLE_NAME='owner_workspace_links' THEN
      -- Não revalidar o conteúdo antigo ao revogar um link na republicação de outra ficha.
      publishing := TG_OP='INSERT' OR (TG_OP='UPDATE' AND
        (OLD.snapshot IS DISTINCT FROM NEW.snapshot OR OLD.implementation_id IS DISTINCT FROM NEW.implementation_id));
    END IF;
    IF TG_OP IN ('UPDATE','DELETE') THEN PERFORM c1.check_row(TG_TABLE_NAME,to_jsonb(OLD),ids,false); END IF;
    IF TG_OP IN ('UPDATE','INSERT') THEN PERFORM c1.check_row(TG_TABLE_NAME,to_jsonb(NEW),ids,publishing); END IF;
  END IF;
  IF TG_OP='TRUNCATE' THEN RETURN NULL; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- BEFORE protege a origem e precede remoções em cascata. AFTER verifica os dados finais
-- caso outro trigger BEFORE tenha modificado a linha. Ambos independem de BYPASSRLS.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'implementation_projects','implementation_owners','implementation_contract_conditions',
    'owner_records','owner_payout_accounts','owner_workspace_links','owner_portal_invitations',
    'owner_intake_links','proposal_share_links','implementation_field_links','implementation_survey_links',
    'portal_visibility_releases','payout_reservations','payout_reservation_adjustments',
    'property_expenses','payout_transfers','payout_payment_requests','op_tasks','op_task_team',
    'op_task_checklist','op_reservation_preparation','op_expenses','initial_charges',
    'stayo_charges','stayo_charge_payments','owner_tasks','attachments','implementation_inspections',
    'property_history_cases','property_history_events','implementation_timeline_steps','implementation_timeline_updates'
  ] LOOP
    EXECUTE format('CREATE TRIGGER c1_before_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION c1.write_guard()', tbl);
    EXECUTE format('CREATE TRIGGER c1_after_write AFTER INSERT OR UPDATE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION c1.write_guard()', tbl);
    EXECUTE format('CREATE TRIGGER c1_before_truncate BEFORE TRUNCATE ON public.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION c1.write_guard()', tbl);
  END LOOP;
END $$;

-- Leitura do time continua sujeita à RLS já existente. Política adicional restritiva
-- para a leitura por titular direto (0013), que não passa pela função de participação.
CREATE FUNCTION c1.project_read_allowed(p_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = pg_catalog AS $$
  SELECT p_id IS NULL OR NOT c1.is_active() OR public.has_admin_role(
    'super_admin','admin','commercial','finance','operations','viewer') IS TRUE OR p_id<>ALL(c1.projects())
$$;
CREATE POLICY c1_project_visibility ON public.implementation_projects AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.project_read_allowed(id));
CREATE POLICY c1_charge_visibility ON public.initial_charges AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.project_read_allowed(implementation_id));
CREATE POLICY c1_owner_task_visibility ON public.owner_tasks AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.project_read_allowed(implementation_id));

-- A pasta de anexos é da pessoa. Restringir apenas caminhos identificados como pertencentes
-- ao imóvel, à pendência ou à vistoria, inclusive quando a conta pertence a mais de um imóvel.
CREATE FUNCTION c1.attachment_read_allowed(path text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog AS $$
  SELECT NOT c1.is_active() OR public.has_admin_role(
      'super_admin','admin','commercial','finance','operations','viewer') IS TRUE OR NOT EXISTS (
    SELECT FROM public.attachments a WHERE a.storage_path=path
      AND c1.attachment_target(a.implementation_id,a.owner_task_id,a.inspection_id,c1.projects()))
$$;
CREATE POLICY c1_attachment_visibility ON public.attachments AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.attachment_read_allowed(storage_path));
CREATE POLICY c1_attachment_storage_visibility ON storage.objects AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (bucket_id<>'owner-attachments' OR c1.attachment_read_allowed(name));

-- As cinco funções abaixo já existem no catálogo alvo. Não criar atalhos novos ou alterar
-- suas ACLs. Uma função ausente é divergência e interrompe a instalação inteira.
DO $$
BEGIN
  PERFORM 'public.owner_can_access_implementation(uuid)'::regprocedure,
          'public.owner_workspace_resolve(text)'::regprocedure,
          'public.owner_workspace_for_account(uuid)'::regprocedure,
          'public.owner_workspace_guest_document(text,uuid)'::regprocedure,
          'public.public_stayo_charge(text)'::regprocedure;
END $$;

CREATE OR REPLACE FUNCTION public.owner_can_access_implementation(p_implementation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT (NOT c1.is_active() OR p_implementation_id<>ALL(c1.projects())) AND EXISTS (
    SELECT FROM public.owner_portal_accounts a WHERE a.id=auth.uid()
      AND (EXISTS (SELECT FROM public.implementation_projects i
        WHERE i.id=p_implementation_id AND i.owner_id=a.owner_id)
      OR EXISTS (SELECT FROM public.implementation_owners m
        WHERE m.implementation_id=p_implementation_id AND m.owner_id=a.owner_id))
  )
$$;

CREATE OR REPLACE FUNCTION public.owner_workspace_resolve(p_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT l.snapshot FROM public.owner_workspace_links l
  JOIN public.implementation_projects p ON p.id=l.implementation_id AND p.owner_id=l.owner_id
  WHERE l.token_hash=p_hash AND l.revoked_at IS NULL AND l.expires_at>now()
    AND c1.snapshot_allowed(l.implementation_id,l.snapshot)
$$;

CREATE OR REPLACE FUNCTION public.owner_workspace_for_account(p_implementation_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT l.snapshot FROM public.owner_workspace_links l
  JOIN public.implementation_projects p ON p.id=l.implementation_id AND p.owner_id=l.owner_id
  WHERE l.implementation_id=p_implementation_id AND l.revoked_at IS NULL AND l.expires_at>now()
    AND public.owner_can_access_implementation(l.implementation_id)
    AND EXISTS (SELECT FROM public.owner_portal_accounts WHERE id=auth.uid() AND role IN ('titular','coproprietario'))
    AND c1.snapshot_allowed(l.implementation_id,l.snapshot)
  ORDER BY l.created_at DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.owner_workspace_guest_document(p_hash text,p_reservation_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_link public.owner_workspace_links%rowtype; v_document text;
BEGIN
  SELECT l.* INTO v_link FROM public.owner_workspace_links l
    JOIN public.implementation_projects p ON p.id=l.implementation_id AND p.owner_id=l.owner_id
    WHERE l.token_hash=p_hash AND l.revoked_at IS NULL AND l.expires_at>now();
  IF NOT FOUND OR NOT c1.snapshot_allowed(v_link.implementation_id,v_link.snapshot)
    OR NOT public.owner_can_access_implementation(v_link.implementation_id)
    OR NOT EXISTS (SELECT FROM public.owner_portal_accounts WHERE id=auth.uid() AND role IN ('titular','coproprietario'))
    THEN RAISE EXCEPTION 'Acesso negado'; END IF;
  IF NOT EXISTS (SELECT FROM jsonb_array_elements(v_link.snapshot->'months') m
    CROSS JOIN LATERAL jsonb_array_elements(m->'reservations') r WHERE r->>'id'=p_reservation_id::text)
    THEN RAISE EXCEPTION 'Reserva não publicada'; END IF;
  SELECT guest_cpf INTO v_document FROM public.payout_reservations
    WHERE id=p_reservation_id AND implementation_id=v_link.implementation_id;
  INSERT INTO public.audit_logs(actor_id,event,entity_type,entity_id,metadata)
    VALUES(auth.uid(),'owner_workspace.guest_document_read','payout_reservation',p_reservation_id,
      jsonb_build_object('implementationId',v_link.implementation_id));
  RETURN v_document;
END $$;

CREATE OR REPLACE FUNCTION public.public_stayo_charge(p_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c.snapshot||jsonb_build_object('status',c.state,
    'paymentStatus',CASE WHEN c.paid_at IS NOT NULL THEN 'paid' ELSE 'pending' END,
    'paidMethod',c.paid_method,'internalNotes','','email','','history','[]'::jsonb)
  FROM public.stayo_charges c WHERE c.token_hash=p_hash AND length(p_hash)=64 AND c.state='open'
    AND c.revoked_at IS NULL AND c.expires_at>now()
    AND (NOT c1.is_active() OR c.implementation_id IS NULL OR c.implementation_id<>ALL(c1.projects()))
$$;

-- Storage gerenciado. Apenas políticas restritivas sobre permissões existentes, sem alterar
-- objetos ou proprietários. O serviço privilegiado usa os controles de operação acima.
CREATE FUNCTION c1.storage_write_allowed(bucket text, object_name text, creating boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  parts text[];
  ids uuid[];
BEGIN
  IF bucket NOT IN ('payout-receipts','op-task-photos','owner-attachments') THEN RETURN true; END IF;
  IF NOT c1.lock_active() THEN RETURN true; END IF;
  ids := c1.projects();
  parts := string_to_array(lower(object_name),'/');
  IF bucket='owner-attachments' THEN
    IF EXISTS (SELECT FROM unnest(ids) AS i WHERE i::text=parts[2]) THEN RETURN false; END IF;
    -- Há arquivos antigos sem UUID da ficha no caminho. Priorizar os vínculos persistidos.
    IF EXISTS (SELECT FROM public.attachments a WHERE a.storage_path=object_name AND
        (c1.attachment_target(a.implementation_id,a.owner_task_id,a.inspection_id,ids)
         OR (a.implementation_id IS NULL AND a.owner_id=ANY(c1.people(ids))))) THEN RETURN false; END IF;
    IF NOT EXISTS (SELECT FROM unnest(c1.people(ids)) person WHERE person::text=parts[1]) THEN RETURN true; END IF;
    IF EXISTS (SELECT FROM public.attachments a WHERE a.storage_path=object_name) THEN RETURN true; END IF;
    -- Na pasta compartilhada, exigir a identificação de outra ficha da mesma pessoa.
    RETURN cardinality(parts)=3 AND EXISTS (SELECT FROM public.implementation_projects p
      WHERE p.id::text=parts[2] AND p.id<>ALL(ids) AND
        (p.owner_id::text=parts[1] OR EXISTS (SELECT FROM public.implementation_owners m
          WHERE m.implementation_id=p.id AND m.owner_id::text=parts[1])));
  END IF;
  IF bucket='payout-receipts' THEN
    RETURN NOT EXISTS (SELECT FROM unnest(ids) AS i WHERE i::text=parts[1])
       AND NOT EXISTS (SELECT FROM public.payout_payment_requests r WHERE r.implementation_id=ANY(ids)
           AND (r.id::text=parts[2] OR r.receipt_path=object_name));
  END IF;
  IF parts[1]='expenses' THEN
    -- O formato anterior sem identificação continua legível, mas não gera novos metadados.
    IF creating AND (cardinality(parts)<>3 OR (parts[2]<>'unassigned' AND NOT EXISTS (
      SELECT FROM public.implementation_projects p WHERE p.id::text=parts[2]))) THEN RETURN false; END IF;
    RETURN NOT EXISTS (SELECT FROM unnest(ids) AS i WHERE i::text=parts[2])
       AND NOT EXISTS (SELECT FROM public.op_expenses e WHERE e.receipt_path=object_name
          AND (e.implementation_id=ANY(ids) OR e.task_id=ANY(c1.tasks(ids))));
  END IF;
  RETURN NOT EXISTS (SELECT FROM unnest(c1.tasks(ids)) AS i WHERE i::text=parts[1])
     AND NOT EXISTS (SELECT FROM public.op_task_checklist k WHERE k.task_id=ANY(c1.tasks(ids))
         AND (k.id::text=parts[2] OR k.photo_path=object_name));
END $$;
CREATE POLICY c1_storage_insert ON storage.objects AS RESTRICTIVE
  FOR INSERT TO anon,authenticated WITH CHECK (c1.storage_write_allowed(bucket_id,name,true));
CREATE POLICY c1_storage_update ON storage.objects AS RESTRICTIVE
  FOR UPDATE TO anon,authenticated USING (c1.storage_write_allowed(bucket_id,name,false))
  WITH CHECK (c1.storage_write_allowed(bucket_id,name,true));
CREATE POLICY c1_storage_delete ON storage.objects AS RESTRICTIVE
  FOR DELETE TO anon,authenticated USING (c1.storage_write_allowed(bucket_id,name,false));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA c1 FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA c1 TO anon,authenticated;
GRANT EXECUTE ON FUNCTION c1.project_read_allowed(uuid), c1.attachment_read_allowed(text),
  c1.storage_write_allowed(text,text,boolean) TO anon,authenticated;
COMMIT;
