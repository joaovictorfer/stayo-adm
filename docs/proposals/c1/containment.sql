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
  active boolean NOT NULL,
  resume_pending boolean NOT NULL DEFAULT false,
  external_hold boolean NOT NULL DEFAULT false,
  revision bigint NOT NULL DEFAULT 0,
  baseline text,
  CHECK (NOT (active AND resume_pending)),
  CHECK (NOT (active OR resume_pending) OR external_hold)
);
INSERT INTO c1.control(singleton,active) VALUES (true, false);
CREATE TABLE c1.changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  active boolean NOT NULL,
  event text NOT NULL CHECK (event IN ('activate','deactivate','resume','resuspend')),
  scope_version jsonb NOT NULL,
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

-- O perímetro é fixo. A associação relatada serve apenas de pré-condição do corte.
CREATE FUNCTION c1.targets() RETURNS TABLE(id uuid, code text, reported uuid, official uuid)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  VALUES ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50'::uuid, 'IMP-00023',
          '828b38a7-9250-48f5-9633-6f11b4183015'::uuid, '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid),
         ('e5c7fbb5-fc64-447a-b2af-01817517c57b', 'IMP-00015',
          '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a', '828b38a7-9250-48f5-9633-6f11b4183015')
$$;

CREATE FUNCTION c1.core_ids() RETURNS uuid[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT array_agg(official ORDER BY code DESC) FROM c1.targets()
$$;

-- A união detecta um terceiro vínculo mesmo se uma das duas fichas estiver sem UUID.
-- Apenas a união EXATA passa na validação. Nenhuma ampliação automática do corte.
CREATE FUNCTION c1.projects() RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(
    SELECT id FROM c1.targets()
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

-- Desligar não libera a sincronização. A retomada operacional exige nova aprovação.
CREATE FUNCTION c1.is_active() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT active OR resume_pending FROM c1.control WHERE singleton),true)
$$;

-- A retomada operacional não autoriza republicação, pagamento ou acesso externo.
CREATE FUNCTION c1.external_hold() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce((SELECT external_hold FROM c1.control WHERE singleton),true)
$$;

-- Todos os escritores mantêm o lock até o fim da transação. Um snapshot antigo
-- em REPEATABLE READ não ultrapassa uma alteração da linha de controle.
CREATE FUNCTION c1.lock_active() RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog AS $$
DECLARE enabled boolean;
BEGIN
  SELECT active OR resume_pending INTO STRICT enabled FROM c1.control WHERE singleton FOR SHARE;
  RETURN enabled;
END $$;

-- Cada mudança de linha produz outra versão física, mesmo se o valor voltar
-- ao original. A aprovação é local e de curta duração. Uma reescrita física
-- também invalida a aprovação. Não incluir os dados de negócio no registro.
CREATE FUNCTION c1.derived_version() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH pilot AS (SELECT id FROM c1.targets()),
  stays AS (
    SELECT id,xmin::text AS xid,ctid::text AS pos FROM public.payout_reservations
    WHERE implementation_id IN (SELECT id FROM pilot)
  ), tasks AS (
    SELECT id,xmin::text AS xid,ctid::text AS pos FROM public.op_tasks
    WHERE implementation_id IN (SELECT id FROM pilot) OR payout_reservation_id IN (SELECT id FROM stays)
  ), versions(kind,key,xid,pos) AS (
    SELECT 'reservation',id::text,xid,pos FROM stays
    UNION ALL SELECT 'task',id::text,xid,pos FROM tasks
    UNION ALL SELECT 'team',id::text,xmin::text,ctid::text FROM public.op_task_team
      WHERE task_id IN (SELECT id FROM tasks)
    UNION ALL SELECT 'checklist',id::text,xmin::text,ctid::text FROM public.op_task_checklist
      WHERE task_id IN (SELECT id FROM tasks)
    UNION ALL SELECT 'preparation',reservation_id::text||item,xmin::text,ctid::text FROM public.op_reservation_preparation
      WHERE reservation_id IN (SELECT id FROM stays)
    UNION ALL SELECT 'task_expense',id::text,xmin::text,ctid::text FROM public.op_expenses
      WHERE implementation_id IN (SELECT id FROM pilot) OR task_id IN (SELECT id FROM tasks)
    UNION ALL SELECT 'expense',id::text,xmin::text,ctid::text FROM public.property_expenses
      WHERE implementation_id IN (SELECT id FROM pilot)
    UNION ALL SELECT 'adjustment',id::text,xmin::text,ctid::text FROM public.payout_reservation_adjustments
      WHERE implementation_id IN (SELECT id FROM pilot) OR reservation_id IN (SELECT id FROM stays)
    UNION ALL SELECT 'transfer',id::text,xmin::text,ctid::text FROM public.payout_transfers
      WHERE implementation_id IN (SELECT id FROM pilot)
        OR id IN (SELECT transfer_id FROM public.payout_payment_requests WHERE implementation_id IN (SELECT id FROM pilot))
    UNION ALL SELECT 'request',id::text,xmin::text,ctid::text FROM public.payout_payment_requests
      WHERE implementation_id IN (SELECT id FROM pilot)
        OR transfer_id IN (SELECT id FROM public.payout_transfers WHERE implementation_id IN (SELECT id FROM pilot))
  ), groups AS (
    SELECT kind,jsonb_build_object('n',count(*),'sha256',encode(sha256(convert_to(
      jsonb_agg(jsonb_build_array(key,xid,pos) ORDER BY key COLLATE "C")::text,'UTF8')),'hex')) AS fingerprint
    FROM versions GROUP BY kind
  )
  SELECT coalesce(jsonb_object_agg(kind,fingerprint),'{}'::jsonb) FROM groups
$$;

-- O operador deve fornecer a versão aprovada separadamente, nunca derivá-la na
-- chamada de corte. A revisão evita reutilizar aprovações de um estado anterior.
CREATE FUNCTION c1.scope_version() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'revision',(SELECT revision FROM c1.control WHERE singleton),
    'state',(SELECT to_jsonb(c)-'singleton' FROM c1.control c WHERE singleton),
    'derived',c1.derived_version(),
    'projects',jsonb_object_agg(p.id::text,jsonb_build_object(
      'xmin',p.xmin::text,'updated_us',extract(epoch FROM p.updated_at)*1000000,
      'code',p.code,'status',p.status,'operational_status',p.operational_status,
      'core_property_id',p.core_property_id)))
  FROM public.implementation_projects p WHERE p.id=ANY(c1.projects())
$$;

-- Conferência de continuidade local, sem acessar dados dos hóspedes. Cada reserva
-- Central deve permanecer junto ao UUID observado, com os mesmos IDs e valores.
-- A origem oficial e a atribuição das despesas exigem conferência independente.
CREATE FUNCTION c1.continuity() RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  WITH pilot AS (
    SELECT p.id,p.core_property_id FROM public.implementation_projects p JOIN c1.targets() t USING(id)
  ), stays AS (
    SELECT id FROM public.payout_reservations WHERE implementation_id IN (SELECT id FROM pilot)
  ), tasks AS (
    SELECT id FROM public.op_tasks WHERE implementation_id IN (SELECT id FROM pilot)
      OR payout_reservation_id IN (SELECT id FROM stays)
  ), items AS (
    SELECT jsonb_build_array('reservation',r.id,r.central_reservation_id,
      CASE WHEN r.central_reservation_id IS NULL THEN p.id ELSE p.core_property_id END,
      r.checkin_date,r.checkout_date,r.gross_cents,r.cleaning_cents,r.platform_fee_cents,
      r.owner_direct_cents,r.payout_flow,r.manual_amounts,r.missing_amounts) AS item
    FROM public.payout_reservations r JOIN pilot p ON p.id=r.implementation_id
    UNION ALL
    SELECT jsonb_build_array('task',t.id,t.payout_reservation_id,t.due_date,t.kind,t.status,t.amount,
      CASE WHEN t.payout_reservation_id IS NULL THEN t.implementation_id END,t.checklist_template_id)
      FROM public.op_tasks t WHERE t.id IN (SELECT id FROM tasks)
    UNION ALL
    SELECT jsonb_build_array('team',m.id,m.task_id,m.staff_id,m.share,m.is_lead)
      FROM public.op_task_team m WHERE m.task_id IN (SELECT id FROM tasks)
    UNION ALL
    SELECT jsonb_build_array('checklist',k.id,k.task_id,k.checked_at IS NOT NULL,k.requires_photo)
      FROM public.op_task_checklist k WHERE k.task_id IN (SELECT id FROM tasks)
    UNION ALL
    SELECT jsonb_build_array('preparation',b.reservation_id,b.item,b.checked)
      FROM public.op_reservation_preparation b WHERE b.reservation_id IN (SELECT id FROM stays)
    UNION ALL
    SELECT jsonb_build_array('task_expense',x.id,x.task_id,x.implementation_id,x.amount,x.status)
      FROM public.op_expenses x WHERE x.implementation_id IN (SELECT id FROM pilot)
       OR x.task_id IN (SELECT id FROM tasks)
    UNION ALL
    SELECT jsonb_build_array('expense',e.id,e.implementation_id,e.occurred_on,e.amount_cents,e.charged_to_owner)
      FROM public.property_expenses e WHERE e.implementation_id IN (SELECT id FROM pilot)
    UNION ALL
    SELECT jsonb_build_array('adjustment',a.id,a.reservation_id,a.implementation_id,a.competence,
      a.field,a.previous_cents,a.previous_missing,a.new_cents)
      FROM public.payout_reservation_adjustments a WHERE a.implementation_id IN (SELECT id FROM pilot)
       OR a.reservation_id IN (SELECT id FROM stays)
    UNION ALL
    SELECT jsonb_build_array('request',q.id,q.implementation_id,q.competence,q.amount_cents,q.transfer_id)
      FROM public.payout_payment_requests q WHERE q.implementation_id IN (SELECT id FROM pilot)
    UNION ALL
    SELECT jsonb_build_array('transfer',f.id,f.implementation_id,f.competence,f.amount_cents,f.paid_on)
      FROM public.payout_transfers f WHERE f.implementation_id IN (SELECT id FROM pilot)
  )
  SELECT encode(sha256(convert_to(coalesce(jsonb_agg(item ORDER BY item),'[]'::jsonb)::text,'UTF8')),'hex')
  FROM items
$$;

-- O lock exclusivo drena os escritores já iniciados e serializa as próximas
-- verificações contra cada BEFORE/AFTER. Revalidar em comando novo sob READ COMMITTED.
CREATE FUNCTION c1.validate_transition(action text, reason text, expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  previous c1.control%ROWTYPE;
  observed jsonb;
  changed text[];
  corrected boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR action IS NULL
      OR action NOT IN ('activate','deactivate','resume','resuspend') OR expected IS NULL
      OR reason IS NULL OR length(btrim(reason)) NOT BETWEEN 1 AND 160
      OR reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'C1 exige READ COMMITTED, ação, versão e autorização' USING ERRCODE='22023';
  END IF;
  SELECT * INTO STRICT previous FROM c1.control WHERE singleton FOR UPDATE;
  IF (action='activate' AND (previous.active OR previous.external_hold))
     OR (action='deactivate' AND NOT previous.active)
     OR (action='resuspend' AND (previous.active OR previous.resume_pending OR NOT previous.external_hold
       OR previous.baseline IS NULL))
     OR (action='resume' AND NOT previous.resume_pending) THEN
    RAISE EXCEPTION 'Transição C1 indisponível' USING ERRCODE='55000';
  END IF;
  -- A desativação conserva o veto. Pode ocorrer antes ou após a reconciliação.
  -- O primeiro corte exige a inversão. A nova suspensão exige os UUIDs oficiais.
  corrected := action IN ('resume','resuspend') OR (action='deactivate' AND EXISTS (
    SELECT FROM c1.targets() t JOIN public.implementation_projects p ON p.id=t.id
    WHERE p.core_property_id=t.official));
  IF c1.projects() IS DISTINCT FROM ARRAY(SELECT id FROM c1.targets() ORDER BY id)
     OR EXISTS (
       SELECT FROM c1.targets() t LEFT JOIN public.implementation_projects p ON p.id=t.id
       WHERE p.id IS NULL OR p.code IS DISTINCT FROM t.code OR p.status::text IS DISTINCT FROM 'ativo'
         OR p.operational_status::text IS DISTINCT FROM 'operacao'
         OR p.core_property_id IS DISTINCT FROM CASE WHEN corrected THEN t.official ELSE t.reported END
     ) OR (SELECT count(*) FROM public.implementation_projects p JOIN c1.targets() t USING(code)) <> 2 THEN
    RAISE EXCEPTION 'Escopo C1 divergente, conferir fichas e vínculos' USING ERRCODE='55000';
  END IF;
  observed := c1.scope_version();
  IF expected IS DISTINCT FROM observed THEN
    -- A exceção reverte a transação, inclusive qualquer INSERT de auditoria.
    -- O log de servidor registra só categorias fixas, jamais o JSON do cliente.
    SELECT array_agg(k ORDER BY k) INTO changed
    FROM unnest(ARRAY['reservation','task','team','checklist','preparation','task_expense',
        'expense','adjustment','transfer','request']) AS v(k)
    WHERE (expected->'derived'->k) IS DISTINCT FROM (observed->'derived'->k);
    RAISE LOG 'C1_VERSION_MISMATCH action=% revision=% actor=% derived=%',
      action,previous.revision,session_user,coalesce(changed,'{}');
    RAISE EXCEPTION 'Versão C1 divergente, repetir a conferência' USING ERRCODE='40001';
  END IF;
  IF EXISTS (SELECT 1 FROM c1.upload_leases) THEN
    RAISE EXCEPTION 'C1 aguarda conclusão das operações externas' USING ERRCODE='55000';
  END IF;
  -- Capacidades legadas não usam as RPCs de workspace. Não prosseguir com tokens ativos.
  -- Os mesmos relacionamentos ficam protegidos por triggers durante a contenção.
  IF action IN ('activate','resume','resuspend') AND EXISTS (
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
  IF action IN ('activate','resume','resuspend') AND EXISTS (
    SELECT FROM public.owner_portal_accounts a WHERE a.owner_id=ANY(c1.people(c1.projects()))
      AND (EXISTS (SELECT FROM public.owner_tasks t WHERE t.owner_id=a.owner_id AND t.implementation_id IS NULL)
        OR EXISTS (SELECT FROM public.attachments x WHERE x.owner_id=a.owner_id AND x.implementation_id IS NULL))
  ) THEN
    RAISE EXCEPTION 'C1 exige revisão de acessos sem ficha de origem' USING ERRCODE='55000';
  END IF;
  IF action IN ('activate','resume','resuspend') AND EXISTS (
    SELECT FROM storage.objects o WHERE o.bucket_id='owner-attachments'
      AND EXISTS (SELECT FROM unnest(c1.people(c1.projects())) person WHERE person::text=lower(split_part(o.name,'/',1)))
      AND NOT EXISTS (SELECT FROM public.attachments a WHERE a.storage_path=o.name)
  ) THEN
    RAISE EXCEPTION 'C1 exige revisão de objetos sem metadado' USING ERRCODE='55000';
  END IF;
  IF action='resume' AND (
      previous.baseline IS NULL OR previous.baseline IS DISTINCT FROM c1.continuity()
      OR EXISTS (
        SELECT FROM public.op_tasks t JOIN public.payout_reservations r ON r.id=t.payout_reservation_id
        WHERE (t.implementation_id=ANY(c1.projects()) OR r.implementation_id=ANY(c1.projects()))
          AND t.implementation_id IS DISTINCT FROM r.implementation_id
      )) THEN
    RAISE EXCEPTION 'Continuidade C1 inconclusiva, revisar reconciliação' USING ERRCODE='55000';
  END IF;
END $$;

CREATE FUNCTION c1.set_active(p_active boolean, p_reason text, p_expected jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
DECLARE action text := CASE WHEN p_active THEN 'activate' WHEN NOT p_active THEN 'deactivate' END;
BEGIN
  PERFORM c1.validate_transition(action,p_reason,p_expected);
  UPDATE c1.control SET active=p_active, resume_pending=NOT p_active, external_hold=true,
    revision=revision+1, baseline=CASE WHEN p_active THEN c1.continuity() ELSE baseline END WHERE singleton;
  INSERT INTO c1.changes(active,event,scope_version,reason) VALUES (p_active,action,p_expected,btrim(p_reason));
END $$;

CREATE FUNCTION c1.resume(p_reason text, p_expected jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
BEGIN
  PERFORM c1.validate_transition('resume',p_reason,p_expected);
  UPDATE c1.control SET resume_pending=false,revision=revision+1 WHERE singleton;
  INSERT INTO c1.changes(active,event,scope_version,reason) VALUES (false,'resume',p_expected,btrim(p_reason));
END $$;

-- Incidente após a retomada. Não promover os dados do ciclo falho a uma
-- nova referência de continuidade. A retomada seguinte volta a conferir
-- a referência original e exige outra versão aprovada.
CREATE FUNCTION c1.resuspend(p_reason text, p_expected jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET lock_timeout='3s' AS $$
BEGIN
  PERFORM c1.validate_transition('resuspend',p_reason,p_expected);
  UPDATE c1.control SET active=true,revision=revision+1 WHERE singleton;
  INSERT INTO c1.changes(active,event,scope_version,reason) VALUES (true,'resuspend',p_expected,btrim(p_reason));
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
CREATE FUNCTION c1.scope_data(external_access boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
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
  enabled := CASE WHEN external_access THEN c1.external_hold() ELSE c1.is_active() END;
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
CREATE FUNCTION public.c1_review_scope() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c1.scope_data(false)
$$;
-- As rotas externas do prestador só usam a projeção de serviço, retida após a retomada.
CREATE FUNCTION public.c1_external_scope() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c1.scope_data(true)
$$;
REVOKE ALL ON FUNCTION public.c1_external_scope() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_external_scope() TO service_role;
REVOKE ALL ON FUNCTION public.c1_review_scope() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_review_scope() TO authenticated, service_role;

-- Mesma filtragem interna por perfil da leitura operacional. O estado de retenção
-- financeira continua verdadeiro após a retomada. Não retorna valores nem titulares.
CREATE FUNCTION public.c1_financial_scope() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c1.scope_data(true)
$$;
REVOKE ALL ON FUNCTION public.c1_financial_scope() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.c1_financial_scope() TO authenticated, service_role;

-- Lê a origem antes de enviar dados ao Storage ou ao provedor com privilégios de serviço.
CREATE FUNCTION public.c1_begin_upload(p_kind text, p_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE enabled boolean := c1.lock_active(); ids uuid[] := c1.projects(); affected boolean; lease_id uuid;
BEGIN
  IF p_kind='attachment' THEN
    SELECT c1.attachment_target(a.implementation_id,a.owner_task_id,a.inspection_id,ids)
      OR (a.implementation_id IS NULL AND a.owner_id=ANY(c1.people(ids)))
      INTO affected FROM public.attachments a WHERE a.id=p_id;
  ELSIF p_kind='owner' THEN
    SELECT o.id=ANY(c1.people(ids)) INTO affected FROM public.owner_records o WHERE o.id=p_id;
  ELSIF p_kind='owner_task' THEN
    SELECT coalesce(t.implementation_id=ANY(ids),t.owner_id=ANY(c1.people(ids)))
      INTO affected FROM public.owner_tasks t WHERE t.id=p_id;
  ELSIF p_kind='receipt' THEN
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
  IF enabled OR (p_kind IN ('receipt','charge','vf','owner','owner_task','attachment') AND c1.external_hold())
    THEN RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501'; END IF;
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

-- A importação permanente está em docs/proposals/owner-import-v1.sql. O importador
-- não altera cadastros locais sem chave oficial. O veto final da C1 independe do cliente.

-- Uma transação por comando do Admin. Manter privilégios, RLS e gatilhos do chamador.
-- Trava a tarefa antes de substituir seus filhos. Uma falha no último passo desfaz os anteriores.
CREATE FUNCTION public.c1_save_team(p_task uuid, p_team jsonb, p_assign boolean) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE lead_name text; expected integer; inserted integer;
BEGIN
  IF public.has_admin_role('super_admin','admin','operations') IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
  END IF;
  PERFORM FROM public.op_tasks WHERE id=p_task AND (NOT p_assign OR kind='limpeza') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa indisponível'; END IF;
  IF jsonb_typeof(p_team) IS DISTINCT FROM 'array' OR p_assign IS NULL THEN
    RAISE EXCEPTION 'Equipe inválida';
  END IF;
  expected := jsonb_array_length(p_team);
  IF expected>0 THEN
    SELECT min(s.name) FILTER(WHERE t.is_lead) INTO lead_name
    FROM jsonb_to_recordset(p_team) t(staff_id uuid,share numeric(5,2),is_lead boolean)
    JOIN public.op_staff s ON s.id=t.staff_id AND s.active
    HAVING count(DISTINCT t.staff_id)=expected AND count(*) FILTER(WHERE t.is_lead)=1
      AND abs(sum(t.share)-100)<=0.01 AND (NOT p_assign OR expected=1);
    IF NOT FOUND THEN RAISE EXCEPTION 'Equipe inválida'; END IF;
  END IF;
  DELETE FROM public.op_task_team WHERE task_id=p_task;
  INSERT INTO public.op_task_team(task_id,staff_id,share,is_lead)
    SELECT p_task,staff_id,share,is_lead FROM jsonb_to_recordset(p_team)
      t(staff_id uuid,share numeric(5,2),is_lead boolean);
  GET DIAGNOSTICS inserted=ROW_COUNT;
  IF inserted<>expected THEN RAISE EXCEPTION 'Equipe incompleta'; END IF;
  IF p_assign THEN
    UPDATE public.op_tasks SET responsible_name=lead_name WHERE id=p_task;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa indisponível'; END IF;
  END IF;
END $$;

CREATE FUNCTION public.c1_apply_template(p_task uuid,p_template uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  IF public.has_admin_role('super_admin','admin','operations') IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
  END IF;
  PERFORM FROM public.op_tasks WHERE id=p_task FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa indisponível'; END IF;
  -- A decisão usa o progresso persistido inclusive se a tela ainda não o viu.
  PERFORM FROM public.op_task_checklist WHERE task_id=p_task FOR UPDATE;
  IF EXISTS (SELECT FROM public.op_task_checklist WHERE task_id=p_task AND
      (checked_at IS NOT NULL OR checked_by IS NOT NULL OR photo_path IS NOT NULL OR nullif(btrim(note),'') IS NOT NULL)) THEN
    RAISE EXCEPTION 'checklist_em_uso';
  END IF;
  IF p_template IS NOT NULL THEN
    PERFORM FROM public.op_checklist_templates WHERE id=p_template AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Modelo indisponível'; END IF;
  END IF;
  DELETE FROM public.op_task_checklist WHERE task_id=p_task;
  UPDATE public.op_tasks SET checklist_template_id=p_template WHERE id=p_task;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa indisponível'; END IF;
  IF p_template IS NOT NULL THEN
    INSERT INTO public.op_task_checklist(task_id,area,label,requires_photo,sort_order)
      SELECT p_task,area,label,requires_photo,sort_order FROM public.op_checklist_template_items
      WHERE template_id=p_template ORDER BY sort_order,id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Modelo sem itens'; END IF;
  END IF;
END $$;

CREATE FUNCTION public.c1_mark_clean(p_project uuid,p_staff uuid,p_date date,p_amount numeric) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE task uuid; staff_name text;
BEGIN
  IF public.has_admin_role('super_admin','admin','operations') IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE='42501';
  END IF;
  IF p_project IS NULL OR p_date IS NULL OR p_amount IS NULL OR p_amount<0 OR p_amount='NaN'::numeric THEN
    RAISE EXCEPTION 'Dados de limpeza inválidos';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_project::text, 7891));
  SELECT name INTO STRICT staff_name FROM public.op_staff WHERE id=p_staff AND active FOR SHARE;
  SELECT id INTO task FROM public.op_tasks WHERE implementation_id=p_project AND kind='limpeza'
    AND status IN ('pendente','em_andamento') AND due_date<=p_date ORDER BY due_date DESC,id LIMIT 1 FOR UPDATE;
  IF task IS NULL THEN
    INSERT INTO public.op_tasks(title,kind,implementation_id,priority,status,due_date,amount,responsible_name)
      VALUES ('Limpeza','limpeza',p_project,'media','concluida',p_date,p_amount,staff_name)
      RETURNING id INTO STRICT task;
  ELSE
    PERFORM FROM public.op_task_checklist WHERE task_id=task FOR UPDATE;
    UPDATE public.op_tasks SET status='concluida',due_date=p_date,amount=p_amount,responsible_name=staff_name
      WHERE id=task AND implementation_id=p_project;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa indisponível'; END IF;
  END IF;
  PERFORM public.c1_save_team(task,jsonb_build_array(jsonb_build_object(
    'staff_id',p_staff,'share',100,'is_lead',true)),false);
END $$;
REVOKE ALL ON FUNCTION public.c1_save_team(uuid,jsonb,boolean),public.c1_apply_template(uuid,uuid),
  public.c1_mark_clean(uuid,uuid,date,numeric) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.c1_save_team(uuid,jsonb,boolean),public.c1_apply_template(uuid,uuid),
  public.c1_mark_clean(uuid,uuid,date,numeric) TO authenticated;

-- A API autenticada do provedor já confirmou o pedido no servidor. Não aceitar
-- a confirmação pelo navegador. Cobrança e pagamento mudam na mesma transação.
CREATE FUNCTION public.c1_confirm_charge(p_charge uuid,p_payment uuid,p_order text,p_amount integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE pay public.stayo_charge_payments%ROWTYPE; charge public.stayo_charges%ROWTYPE;
BEGIN
  SELECT * INTO STRICT charge FROM public.stayo_charges WHERE id=p_charge FOR UPDATE;
  SELECT * INTO STRICT pay FROM public.stayo_charge_payments WHERE id=p_payment AND charge_id=p_charge
    AND provider_order_id=p_order AND amount_cents=p_amount FOR UPDATE;
  IF pay.status='paid' AND charge.paid_at IS NOT NULL AND charge.paid_method=pay.method
       AND charge.paid_amount_cents=pay.amount_cents THEN RETURN; END IF;
  IF pay.status<>'pending' OR charge.paid_at IS NOT NULL OR charge.state<>'open'
       OR charge.revoked_at IS NOT NULL OR charge.expires_at IS NULL OR charge.expires_at<=now() THEN
    RAISE EXCEPTION 'Cobrança alterada. Conferir pagamento.';
  END IF;
  UPDATE public.stayo_charge_payments SET status='paid',updated_at=now() WHERE id=pay.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pagamento indisponível'; END IF;
  UPDATE public.stayo_charges SET paid_at=now(),paid_method=pay.method,paid_amount_cents=pay.amount_cents
    WHERE id=charge.id AND paid_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cobrança indisponível'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.c1_confirm_charge(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.c1_confirm_charge(uuid,uuid,text,integer) TO service_role;

-- Referências publicadas em outro imóvel não podem incluir reservas sob revisão.
-- Aplicar também a snapshots antigos, sem reescrevê-los ou tocar no hash do link.
CREATE FUNCTION c1.snapshot_allowed(project uuid, snapshot jsonb, publishing boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE m jsonb; item jsonb; source_project uuid; ref uuid;
BEGIN
  -- Mesmo desligado, não servir uma referência de outro imóvel ou sem origem comprovada.
  IF project IS NULL OR (c1.external_hold() AND project=ANY(c1.projects()))
     OR snapshot->>'implementationId' IS DISTINCT FROM project::text
     OR jsonb_typeof(snapshot->'months') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(snapshot->'months') LOOP
    IF jsonb_typeof(m->'reservations') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(m->'reservations') LOOP
      ref := (item->>'id')::uuid;
      IF publishing AND item ?| ARRAY['guestName','guest_name','cpfMasked','guest_cpf','guest_document','identityPending']
         THEN RETURN false; END IF;
      SELECT implementation_id INTO source_project FROM public.payout_reservations WHERE id=ref;
      IF NOT FOUND OR source_project IS DISTINCT FROM project THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  IF snapshot ? 'history' THEN
    IF jsonb_typeof(snapshot->'history') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(snapshot->'history') LOOP
      ref := (item->>'id')::uuid;
      -- Referência inexistente, duplicada, privada ou de outro imóvel invalida a publicação inteira.
      SELECT (SELECT h.visible_project FROM (
        SELECT id,CASE WHEN owner_visible THEN implementation_id END AS visible_project FROM public.implementation_timeline_updates
        UNION ALL SELECT id,CASE WHEN owner_visible THEN implementation_id END FROM public.implementation_inspections
        UNION ALL SELECT id,CASE WHEN done_at IS NOT NULL THEN implementation_id END FROM public.implementation_timeline_steps
        UNION ALL SELECT e.id,CASE WHEN c.category IN ('compra','vistoria','manutencao','higienizacao') THEN c.implementation_id END
          FROM public.property_history_events e JOIN public.property_history_cases c ON c.id=e.case_id
      ) h WHERE h.id=ref) INTO source_project;
      IF source_project IS DISTINCT FROM project THEN RETURN false; END IF;
    END LOOP;
  END IF;
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR cardinality_violation THEN RETURN false;
END $$;

-- Projeção na própria RPC. Chamadas diretas e snapshots anteriores não dependem do filtro da tela.
-- Não alterar o JSONB original nem recomputar valores de uma competência publicada.
CREATE FUNCTION c1.public_snapshot(project uuid, snapshot jsonb, legacy boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE months jsonb; history jsonb;
BEGIN
  IF NOT c1.snapshot_allowed(project,snapshot) THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object(
    'competence',CASE WHEN m->>'competence' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN m->>'competence' END,
    'total',(m->>'total')::numeric, 'ownerTotal',(m->>'ownerTotal')::numeric,
    'airbnbReceived',(m->>'airbnbReceived')::numeric, 'expenses',(m->>'expenses')::numeric,
    'transferred',(m->>'transferred')::numeric, 'closingAmount',(m->>'closingAmount')::numeric,
    'balance',(m->>'balance')::numeric,
    'reservations',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',r->>'id',
      'code',CASE WHEN r->>'code' ~ '^RSV-[0-9]{1,9}$' THEN r->>'code' ELSE 'Reserva' END,
      'channel',CASE WHEN r->>'channel' IN ('direta','airbnb','booking','decolar') THEN r->>'channel' ELSE 'outro' END,
      'checkin',(r->>'checkin')::date, 'checkout',(r->>'checkout')::date,
      'total',(r->>'total')::numeric, 'stayo',(r->>'stayo')::numeric, 'owner',(r->>'owner')::numeric,
      'directReceipt',(r->>'directReceipt')::numeric, 'directConfirmed',(r->>'directConfirmed')::boolean
    ) || CASE WHEN legacy THEN jsonb_build_object('guestName','Reserva','cpfMasked',NULL) ELSE '{}'::jsonb END
      ORDER BY ri) FROM jsonb_array_elements(m->'reservations') WITH ORDINALITY rr(r,ri)), '[]'::jsonb)
  ) ORDER BY mi) INTO months FROM jsonb_array_elements(snapshot->'months') WITH ORDINALITY mm(m,mi);
  SELECT jsonb_agg(jsonb_build_object('id',e->>'id', 'date',left(e->>'date',10)::date, 'category',category, 'title',category,
    'status',CASE WHEN e->>'status' IN ('concluido','completed','aberta','em_andamento','scheduled','agendada',
        'in_progress','aguardando_entrega','parcial','recebido','pendencia','cancelado','cancelled','registrado')
        THEN e->>'status' ELSE 'registrado' END) ORDER BY ei)
    INTO history FROM jsonb_array_elements(snapshot->'history') WITH ORDINALITY h(e,ei)
    CROSS JOIN LATERAL (SELECT CASE WHEN e->>'category' IN ('Vistoria','Implantação','Compra','Manutenção','Higienização')
      THEN e->>'category' ELSE 'Atualização' END AS category) labels;
  RETURN jsonb_build_object(
    'implementationId',project,'propertyName','Imóvel',
    'code',CASE WHEN snapshot->>'code' ~ '^IMP-[0-9]{1,9}$' THEN snapshot->>'code' ELSE 'Imóvel' END,
    'situation','operacao','publishedAt',CASE WHEN snapshot->>'publishedAt'
      ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$'
      THEN snapshot->>'publishedAt' END,'fee',(snapshot->>'fee')::numeric,
    'months',coalesce(months,'[]'::jsonb),'history',coalesce(history,'[]'::jsonb));
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION c1.attachment_target(project uuid,task uuid,inspection uuid,ids uuid[])
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(project=ANY(ids),false)
    OR EXISTS (SELECT FROM public.owner_tasks t WHERE t.id=task AND t.implementation_id=ANY(ids))
    OR EXISTS (SELECT FROM public.implementation_inspections i WHERE i.id=inspection AND i.implementation_id=ANY(ids))
$$;

-- Não conceder EXECUTE aos clientes. SECURITY DEFINER apenas no trigger, com caminho fixo,
-- para a RLS do chamador não transformar um registro protegido em ausência de vínculo.
CREATE FUNCTION c1.check_row(relation text, val jsonb, ids uuid[]) RETURNS void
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

-- Integridade permanente, inclusive quando a C1 está desligada. Mesma chave de
-- admin_finalize_payout (0087). A consulta roda com o dono do trigger sem expor
-- baixas, montantes ou detalhes de outras fichas ao solicitante.
CREATE FUNCTION c1.guard_competence(relation text, source jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE
  project uuid := (source->>'implementation_id')::uuid;
  month_key text := coalesce(source->>'competence',
    left(coalesce(source->>'checkin_date',source->>'occurred_on'),7));
  real_project uuid;
  real_month text;
BEGIN
  -- Um snapshot anterior ao lock poderia ocultar uma baixa concorrente.
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Reinicie em READ COMMITTED para conferir a competência' USING ERRCODE='40001';
  END IF;
  IF relation='payout_reservation_adjustments' THEN
    SELECT implementation_id,to_char(checkin_date,'YYYY-MM') INTO STRICT real_project,real_month
      FROM public.payout_reservations WHERE id=(source->>'reservation_id')::uuid FOR SHARE;
    IF (project,month_key) IS DISTINCT FROM (real_project,real_month) THEN
      RAISE EXCEPTION 'Competência indisponível' USING ERRCODE='PT409';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(project::text||month_key,0));
  -- Pagamento parcial ou complementar continua regido pelas RPCs e políticas
  -- financeiras existentes. O primeiro repasse já preserva a base do fechamento.
  IF relation <> 'payout_transfers' AND EXISTS (
    SELECT FROM public.payout_transfers WHERE implementation_id=project AND competence=month_key
  ) THEN
    RAISE EXCEPTION 'Competência indisponível' USING ERRCODE='PT409';
  END IF;
END $$;

CREATE FUNCTION c1.write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ids uuid[]; publishing boolean := false; enabled boolean := c1.lock_active();
BEGIN
  IF enabled OR (TG_TABLE_NAME IN (
      'implementation_projects','implementation_owners','owner_records','owner_payout_accounts',
      'implementation_contract_conditions','owner_workspace_links','owner_portal_invitations',
      'owner_intake_links','proposal_share_links','implementation_field_links','implementation_survey_links',
      'portal_visibility_releases','payout_transfers','payout_payment_requests','initial_charges',
      'stayo_charges','stayo_charge_payments','owner_tasks','attachments') AND c1.external_hold()) THEN
    IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501'; END IF;
    ids := c1.projects();
    IF TG_OP IN ('UPDATE','DELETE') THEN PERFORM c1.check_row(TG_TABLE_NAME,to_jsonb(OLD),ids); END IF;
    IF TG_OP IN ('UPDATE','INSERT') THEN PERFORM c1.check_row(TG_TABLE_NAME,to_jsonb(NEW),ids); END IF;
  END IF;
  -- C1.3. Um token sem autorização do pagador não pode entregar o documento.
  -- Não emitir ou renovar links inutilizáveis, inclusive por clientes antigos.
  -- O veto independe do vínculo atual, do estado operacional e da origem alegada.
  IF TG_TABLE_NAME='stayo_charges' AND TG_OP IN ('INSERT','UPDATE') THEN
    IF NEW.state='open' AND NEW.revoked_at IS NULL AND
      (TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state OR OLD.revoked_at IS NOT NULL
       OR OLD.token_hash IS DISTINCT FROM NEW.token_hash
       OR OLD.expires_at IS DISTINCT FROM NEW.expires_at
       OR OLD.snapshot IS DISTINCT FROM NEW.snapshot) THEN
      RAISE EXCEPTION 'Emissão de links de cobrança indisponível.' USING ERRCODE='42501';
    END IF;
  END IF;
  -- Não revalidar o conteúdo antigo ao revogar uma publicação. Um snapshot novo
  -- deve coincidir integralmente com a projeção permitida, mesmo fora do corte.
  IF TG_TABLE_NAME='owner_workspace_links' AND TG_OP IN ('INSERT','UPDATE') THEN
    publishing := TG_OP='INSERT' OR (OLD.snapshot IS DISTINCT FROM NEW.snapshot
      OR OLD.implementation_id IS DISTINCT FROM NEW.implementation_id OR OLD.owner_id IS DISTINCT FROM NEW.owner_id);
    IF publishing THEN
      -- Serializar referência e remoção. A leitura seguinte deve enxergar eventual
      -- exclusão já confirmada, inclusive em uma publicação iniciada antes dela.
      IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
        RAISE EXCEPTION 'Reinicie a publicação em READ COMMITTED' USING ERRCODE='40001';
      END IF;
      PERFORM r.id FROM public.payout_reservations r
        WHERE r.id IN (SELECT (k #>> '{}')::uuid FROM jsonb_path_query(
          NEW.snapshot,'$.months[*].reservations[*].id') AS refs(k))
        ORDER BY r.id FOR SHARE;
      IF NOT c1.snapshot_allowed(NEW.implementation_id,NEW.snapshot,true) THEN
        RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501';
      END IF;
      IF c1.public_snapshot(NEW.implementation_id,NEW.snapshot) IS DISTINCT FROM NEW.snapshot THEN
        RAISE EXCEPTION 'Revise os campos da publicação' USING ERRCODE='42501';
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME IN ('payout_reservations','payout_transfers','property_expenses','payout_reservation_adjustments') THEN
    -- A FK de tarefa faria SET NULL e a de preparação CASCADE. Não perder a
    -- associação ao remover uma reserva da Central, mesmo se a dependência
    -- só apareceu depois da leitura do job. O DELETE já trava a linha pai.
    IF TG_TABLE_NAME='payout_reservations' AND TG_OP='DELETE' AND TG_WHEN='BEFORE' THEN
      IF OLD.central_reservation_id IS NOT NULL AND (
        cardinality(OLD.manual_amounts)>0
        OR EXISTS (SELECT FROM public.op_tasks WHERE payout_reservation_id=OLD.id)
        OR EXISTS (SELECT FROM public.op_reservation_preparation WHERE reservation_id=OLD.id)
        OR EXISTS (SELECT FROM public.payout_reservation_adjustments WHERE reservation_id=OLD.id)
        OR EXISTS (SELECT FROM public.owner_workspace_links l WHERE l.snapshot @>
          jsonb_build_object('months',jsonb_build_array(jsonb_build_object('reservations',
            jsonb_build_array(jsonb_build_object('id',OLD.id))))))
      ) THEN
        RAISE EXCEPTION 'Reserva com dependências. Revisão necessária.' USING ERRCODE='PT409';
      END IF;
    END IF;
    IF TG_OP='TRUNCATE' AND EXISTS (SELECT FROM public.payout_transfers) THEN
      RAISE EXCEPTION 'Competência indisponível' USING ERRCODE='PT409';
    END IF;
    IF TG_WHEN='BEFORE' AND TG_OP IN ('UPDATE','DELETE') THEN
      PERFORM c1.guard_competence(TG_TABLE_NAME,to_jsonb(OLD));
    END IF;
    IF TG_OP IN ('INSERT','UPDATE') THEN
      PERFORM c1.guard_competence(TG_TABLE_NAME,to_jsonb(NEW));
    END IF;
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
  SELECT p_id IS NULL OR NOT c1.external_hold() OR public.has_admin_role(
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
  SELECT NOT c1.external_hold() OR public.has_admin_role(
      'super_admin','admin','commercial','finance','operations','viewer') IS TRUE OR NOT EXISTS (
    SELECT FROM public.attachments a WHERE a.storage_path=path
      AND c1.attachment_target(a.implementation_id,a.owner_task_id,a.inspection_id,c1.projects()))
$$;
CREATE POLICY c1_attachment_visibility ON public.attachments AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.attachment_read_allowed(storage_path));
CREATE POLICY c1_attachment_storage_visibility ON storage.objects AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (bucket_id<>'owner-attachments' OR c1.attachment_read_allowed(name));

-- As cinco funções abaixo já existem no catálogo alvo. Somente a cobrança pública
-- perde EXECUTE neste grupo. Uma função ausente interrompe a instalação inteira.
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
  SELECT (NOT c1.external_hold() OR p_implementation_id<>ALL(c1.projects())) AND EXISTS (
    SELECT FROM public.owner_portal_accounts a WHERE a.id=auth.uid()
      AND (EXISTS (SELECT FROM public.implementation_projects i
        WHERE i.id=p_implementation_id AND i.owner_id=a.owner_id)
      OR EXISTS (SELECT FROM public.implementation_owners m
        WHERE m.implementation_id=p_implementation_id AND m.owner_id=a.owner_id))
  )
$$;

-- O cliente anterior trata NULL como acesso indisponível. Nunca entregar uma
-- projeção financeira em resposta a uma chave pública, nem para uma sessão existente.
CREATE OR REPLACE FUNCTION public.owner_workspace_resolve(p_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT NULL::jsonb
$$;

-- A participação em outra ficha não transfere a autorização financeira. O
-- beneficiário precisa coincidir com a publicação e ter uma conta vinculada.
CREATE FUNCTION c1.workspace_recipient(project uuid, recipient uuid, require_session boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.implementation_projects p
    JOIN public.owner_records o ON o.id=p.owner_id AND o.core_owner_id=p.core_owner_id
    JOIN public.owner_portal_accounts a ON a.owner_id=o.id
    WHERE p.id=project AND p.owner_id=recipient AND p.status='ativo'
      AND p.operational_status='operacao' AND p.core_property_id IS NOT NULL
      AND o.lifecycle_status='ativo' AND o.core_owner_id IS NOT NULL
      AND NOT EXISTS (SELECT FROM public.owner_records d WHERE d.core_owner_id=o.core_owner_id AND d.id<>o.id)
      AND (NOT require_session OR (a.id=auth.uid() AND public.owner_can_access_implementation(project)))
      AND a.role IN ('titular','coproprietario')
      AND NOT EXISTS (SELECT FROM public.implementation_owners m WHERE m.implementation_id=p.id
        AND m.owner_id=o.id AND m.role IS DISTINCT FROM
          CASE WHEN a.role='titular' THEN 'proprietario' ELSE 'coproprietario' END)
      AND (a.role='titular' OR EXISTS (SELECT FROM public.implementation_owners m
        WHERE m.implementation_id=p.id AND m.owner_id=o.id AND m.role='coproprietario'))
      AND (NOT c1.external_hold() OR project<>ALL(c1.projects()))
  )
$$;

CREATE FUNCTION public.owner_workspace_resolve_v12(p_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object('authenticationRequired',true)
  FROM public.owner_workspace_links l
  WHERE p_hash ~ '^[a-f0-9]{64}$' AND l.token_hash=p_hash
    AND l.revoked_at IS NULL AND l.expires_at>now()
    AND c1.workspace_recipient(l.implementation_id,l.owner_id,false)
    AND c1.snapshot_allowed(l.implementation_id,l.snapshot)
    AND NOT EXISTS (SELECT FROM public.owner_workspace_links newer
      WHERE newer.implementation_id=l.implementation_id AND (newer.created_at,newer.id)>(l.created_at,l.id))
$$;

CREATE FUNCTION c1.account_snapshot(project uuid, legacy boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN l.revoked_at IS NULL AND l.expires_at>now()
    AND c1.workspace_recipient(project,l.owner_id,true)
    THEN c1.public_snapshot(project,l.snapshot,legacy) END
  FROM public.owner_workspace_links l WHERE l.implementation_id=project
  -- Recusar a última versão inválida, sem substituir por outra.
  ORDER BY l.created_at DESC,l.id DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.owner_workspace_for_account(p_implementation_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c1.account_snapshot(p_implementation_id,true)
$$;
CREATE FUNCTION public.owner_workspace_for_account_v12(p_implementation_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT c1.account_snapshot(p_implementation_id,false)
$$;

-- O novo servidor não pode publicar em um banco que ainda expõe o relatório pelo link.
CREATE FUNCTION public.admin_publish_owner_workspace_v12(p_implementation_id uuid,p_hash text,p_snapshot jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE recipient uuid;
BEGIN
  IF public.has_admin_role(VARIADIC ARRAY['super_admin','admin','operations','finance']::public.admin_role[]) IS NOT TRUE
    THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  SELECT owner_id INTO recipient FROM public.implementation_projects WHERE id=p_implementation_id FOR UPDATE;
  IF c1.external_hold() AND p_implementation_id=ANY(c1.projects()) THEN
    RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501'; END IF;
  IF NOT c1.workspace_recipient(p_implementation_id,recipient,false)
    THEN RAISE EXCEPTION 'Verifique o acesso do beneficiário' USING ERRCODE='42501'; END IF;
  RETURN public.admin_publish_owner_workspace(p_implementation_id,p_hash,p_snapshot);
END $$;

-- A implementação legada só é chamada pelo wrapper verificado. Impedir a
-- publicação por clientes anteriores durante uma atualização parcial.
REVOKE EXECUTE ON FUNCTION public.admin_publish_owner_workspace(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.owner_workspace_resolve_v12(text),
  public.owner_workspace_for_account_v12(uuid),public.admin_publish_owner_workspace_v12(uuid,text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.owner_workspace_resolve_v12(text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.owner_workspace_for_account_v12(uuid),
  public.admin_publish_owner_workspace_v12(uuid,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.owner_workspace_guest_document(p_hash text,p_reservation_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  -- Compatibilidade com clientes antigos, sem consultar reserva, documento ou titularidade.
  RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
END $$;

-- O histórico de vínculo não identifica o pagador autorizado do snapshot.
-- Mesmo uma concessão indevida de EXECUTE não deve permitir leitura por token.
CREATE OR REPLACE FUNCTION public.public_stayo_charge(p_hash text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Link indisponível.' USING ERRCODE='42501';
END $$;
REVOKE EXECUTE ON FUNCTION public.public_stayo_charge(text)
  FROM PUBLIC,anon,authenticated,service_role;

-- O contexto 0087 é uma extração completa, inclusive do destinatário Pix.
-- Preservar o OID e as ACLs. Parar se a origem a substituir não for a revisada.
DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=
    'public.admin_payout_context(uuid,text)'::regprocedure) IS DISTINCT FROM '4391acd1ddd02d0b888dd52e80c85b57' THEN
    RAISE EXCEPTION 'Contexto financeiro divergente da versão revisada' USING ERRCODE='55000';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.admin_payout_context(p_implementation_id uuid,p_competence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v jsonb;
BEGIN
  IF public.has_admin_role('super_admin','admin','finance') IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso financeiro restrito' USING ERRCODE='42501';
  END IF;
  IF c1.external_hold() AND p_implementation_id=ANY(c1.projects()) THEN
    RAISE EXCEPTION 'Vínculo em revisão' USING ERRCODE='42501';
  END IF;
  IF p_competence !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Competência inválida'; END IF;
  PERFORM 1 FROM public.implementation_projects WHERE id=p_implementation_id AND status='ativo' AND core_property_id IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Imóvel não elegível'; END IF;
  SELECT jsonb_build_object(
    'fee',coalesce((SELECT administration_fee FROM public.implementation_contract_conditions
      WHERE implementation_id=p_implementation_id),20),
    'reservations',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.payout_reservations r
      WHERE implementation_id=p_implementation_id AND to_char(checkin_date,'YYYY-MM')=p_competence),'[]'::jsonb),
    'expenses',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.property_expenses e
      WHERE implementation_id=p_implementation_id AND to_char(occurred_on,'YYYY-MM')=p_competence),'[]'::jsonb),
    'transfers',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.payout_transfers t
      WHERE implementation_id=p_implementation_id AND competence=p_competence),'[]'::jsonb),
    'recipient',(SELECT jsonb_build_object('name',coalesce(a.account_holder,o.name),
      'pixType',a.pix_type,'pixKey',a.pix_key,'city',pr.city)
      FROM public.implementation_projects p JOIN public.owner_records o ON o.id=p.owner_id
      JOIN public.owner_payout_accounts a ON a.implementation_id=p.id
      LEFT JOIN public.owner_onboarding_profiles pr ON pr.implementation_id=p.id
      WHERE p.id=p_implementation_id)) INTO v;
  RETURN v;
END $$;

-- Revalidar na origem os IDs das linhas a emitir. Sem valores, URLs ou nomes na chamada.
-- Invoker preserva a visibilidade do solicitante. Um item inconclusivo nega todo o lote.
CREATE FUNCTION public.c1_payout_export_allowed(p_sections jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  scope jsonb;
  s record;
BEGIN
  IF auth.uid() IS NULL OR public.has_admin_role('super_admin','admin','finance') IS NOT TRUE
     OR jsonb_typeof(p_sections) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sections)=0 THEN
    RETURN false;
  END IF;
  scope := public.c1_financial_scope();
  FOR s IN SELECT * FROM jsonb_to_recordset(p_sections) AS x(
      project uuid,code text,reservations uuid[],expenses uuid[],transfers uuid[],receipts uuid[]) LOOP
    IF s.reservations IS NULL OR s.expenses IS NULL OR s.transfers IS NULL OR s.receipts IS NULL
      OR scope->'implementation_ids' ? s.project::text
      OR NOT EXISTS (SELECT FROM public.implementation_projects p WHERE p.id=s.project
        AND p.code=s.code AND p.status='ativo' AND p.core_property_id IS NOT NULL
        AND NOT (scope->'core_property_ids' ? p.core_property_id::text))
      OR cardinality(s.reservations)<>(SELECT count(*) FROM public.payout_reservations r
        WHERE r.id=ANY(s.reservations) AND r.implementation_id=s.project)
      OR cardinality(s.expenses)<>(SELECT count(*) FROM public.property_expenses e
        WHERE e.id=ANY(s.expenses) AND e.implementation_id=s.project)
      OR cardinality(s.transfers)<>(SELECT count(*) FROM public.payout_transfers t
        WHERE t.id=ANY(s.transfers) AND t.implementation_id=s.project)
      OR cardinality(s.receipts)<>(SELECT count(*) FROM public.payout_payment_requests q
        WHERE q.id=ANY(s.receipts) AND q.implementation_id=s.project AND q.transfer_id=ANY(s.transfers)
         AND q.receipt_path=s.project::text||'/'||q.id::text||'/receipt') THEN RETURN false;
    END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.c1_payout_export_allowed(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.c1_payout_export_allowed(jsonb) TO authenticated;

-- RLS também cobre assinatura direta pelo SDK. Não abrange URLs já assinadas.
CREATE FUNCTION c1.receipt_visible(bucket text, object_name text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  parts text[] := string_to_array(lower(object_name),'/');
  ids uuid[];
BEGIN
  IF bucket NOT IN ('payout-receipts','op-task-photos') OR NOT c1.external_hold() THEN RETURN true; END IF;
  ids := c1.projects();
  IF bucket='payout-receipts' THEN
    IF public.has_admin_role('super_admin','admin','finance') IS NOT TRUE THEN RETURN false; END IF;
    RETURN EXISTS (SELECT FROM public.payout_payment_requests q
      WHERE q.implementation_id<>ALL(ids)
      AND object_name=q.implementation_id::text||'/'||q.id::text||'/receipt'
      AND NOT EXISTS (SELECT FROM public.payout_transfers t WHERE t.id=q.transfer_id AND t.implementation_id<>q.implementation_id))
      AND NOT EXISTS (SELECT FROM public.payout_payment_requests q
        WHERE q.receipt_path=object_name AND q.implementation_id=ANY(ids));
  END IF;
  IF public.has_admin_role('super_admin','admin','commercial','operations','finance','viewer') IS NOT TRUE
    THEN RETURN false; END IF;
  RETURN NOT (parts[1]='expenses' AND EXISTS (SELECT FROM unnest(ids) i WHERE i::text=parts[2]))
    AND NOT EXISTS (SELECT FROM public.op_expenses e WHERE e.receipt_path=object_name
      AND (e.implementation_id=ANY(ids) OR e.task_id=ANY(c1.tasks(ids))));
END $$;
CREATE POLICY c1_receipt_read ON storage.objects AS RESTRICTIVE
  FOR SELECT TO anon,authenticated USING (c1.receipt_visible(bucket_id,name));

-- Storage gerenciado. Apenas políticas restritivas sobre permissões existentes, sem alterar
-- objetos ou proprietários. O serviço privilegiado usa os controles de operação acima.
CREATE FUNCTION c1.storage_write_allowed(bucket text, object_name text, creating boolean)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  parts text[];
  ids uuid[];
BEGIN
  IF bucket NOT IN ('payout-receipts','op-task-photos','owner-attachments') THEN RETURN true; END IF;
  IF NOT c1.lock_active() AND NOT (bucket IN ('owner-attachments','payout-receipts')
    AND c1.external_hold()) THEN RETURN true; END IF;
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
GRANT EXECUTE ON FUNCTION c1.receipt_visible(text,text), c1.project_read_allowed(uuid), c1.attachment_read_allowed(text),
  c1.storage_write_allowed(text,text,boolean) TO anon,authenticated;
COMMIT;
