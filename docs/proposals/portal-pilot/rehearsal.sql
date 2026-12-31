-- EXCLUSIVAMENTE laboratório sintético. Não é migration nem procedimento de produção.
-- Uma instrução indivisível. O ensaio não corrige cadastro, titularidade ou financeiro.
-- A origem é o manifesto sintético revisado por central_reservation_id, nunca o nome.
do $pilot$
declare
  veneto constant uuid := 'e5c7fbb5-fc64-447a-b2af-01817517c57b';
  ravena constant uuid := 'aa6bcfe3-daff-48a8-b5da-7968fcb68e50';
  d306 constant uuid := '828b38a7-9250-48f5-9633-6f11b4183015';
  a206 constant uuid := '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a';
  a106 constant uuid := '179ea1e1-2512-497b-9d3e-05c4c4c15cd8';
  pair_ids constant uuid[] := array[veneto,ravena];
  previous record;
  current_state record;
  approval record;
  affected integer;
begin
  -- Nenhuma escrita fora do schema sintético. Nem sequer adquirir locks de
  -- tabelas de negócio se o ambiente e a sessão isolada não forem comprovados.
  if current_database() !~ '^stayo_pilot_lab_[0-9a-f]{24}$'
     or inet_server_addr() is distinct from '127.0.0.1'::inet
     or to_regclass('public.implementation_projects') is not null
     or to_regclass('public.payout_reservations') is not null
     or pg_my_temp_schema() = 0
     or to_regclass('pg_temp.pilot_lab_guard') is null
     or current_setting('session_replication_role') <> 'origin'
     or current_setting('transaction_isolation') <> 'read committed'
  then raise exception 'laboratório sintético obrigatório'; end if;
  select * into strict approval from pg_temp.pilot_lab_guard;
  if (approval.database_name = current_database() and approval.pid = pg_backend_pid()
      and approval.cluster_started = pg_postmaster_start_time()
      and approval.approved and approval.reviewed_at <= clock_timestamp()
      and clock_timestamp() < approval.reviewed_at + interval '10 minutes') is not true
  then raise exception 'aprovação sintética inválida'; end if;

  -- Todos os escritores destas tabelas ficam excluídos, inclusive de outros imóveis.
  -- Um escritor prévio interrompe o ensaio em vez de ser aguardado. Leituras seguem.
  lock table pilot_lab.implementation_projects, pilot_lab.payout_reservations,
    pilot_lab.op_tasks, pilot_lab.op_task_checklist, pilot_lab.op_task_team,
    pilot_lab.op_expenses, pilot_lab.op_reservation_preparation,
    pilot_lab.payout_reservation_adjustments, pilot_lab.property_expenses,
    pilot_lab.payout_payment_requests, pilot_lab.payout_transfers,
    pilot_lab.owner_workspace_links, pilot_lab.owner_portal_invitations,
    pilot_lab.owner_portal_accounts, pilot_lab.implementation_owners, pilot_lab.owner_records,
    pilot_lab.stayo_charges, pilot_lab.stayo_charge_payments, pilot_lab.audit_logs
    in share row exclusive mode nowait;
  -- SELECT FOR UPDATE em andamento não conflita com o lock de tabela acima.
  perform from pilot_lab.implementation_projects where id=any(pair_ids) for update nowait;
  perform from pilot_lab.payout_reservations where implementation_id=any(pair_ids) for update nowait;
  perform from pilot_lab.op_tasks where implementation_id=any(pair_ids) for update nowait;

  select * into strict previous from pg_temp.pilot_state;
  if previous.catalog_revision is distinct from approval.catalog_revision
     or exists (
       select from pg_class c where c.relnamespace='pilot_lab'::regnamespace
       and c.relkind='r' and row_security_active(c.oid))
     or not exists (select from pg_attribute where attrelid='pilot_lab.implementation_projects'::regclass
                    and attname='core_property_id' and not attnotnull and not attisdropped)
     or exists (
       select from (values
         ('pilot_lab.implementation_projects'::regclass,'core_property_id',true),
         ('pilot_lab.payout_reservations'::regclass,'central_reservation_id',false),
         ('pilot_lab.op_tasks'::regclass,'payout_reservation_id',true)
       ) k(rel,col,partial) where not exists (
         select from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0]
         where i.indrelid=k.rel and a.attname=k.col and i.indisunique and i.indimmediate
           and i.indisvalid and i.indisready and i.indislive and i.indnkeyatts=1 and i.indexprs is null
           and case when k.partial then pg_get_expr(i.indpred,i.indrelid)=format('(%I IS NOT NULL)',a.attname)
                    else i.indpred is null end))
     or not exists (select from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid
        where c.conrelid='pilot_lab.op_tasks'::regclass and c.contype='f' and c.convalidated
          and c.confrelid='pilot_lab.payout_reservations'::regclass and c.confdeltype='n'
          and c.conkey=array[a.attnum] and a.attname='payout_reservation_id')
     or not exists (select from pg_trigger where tgrelid='pilot_lab.implementation_projects'::regclass
         and tgname='implementation_require_app_link_for_active' and tgenabled in ('A','O'))
     or not exists (select from pg_trigger where tgrelid='pilot_lab.payout_reservations'::regclass
         and tgname='op_reservation_routine_ins' and tgenabled in ('A','O')
         and tgfoid='pilot_lab.op_reservation_routine_sync()'::regprocedure)
  then raise exception 'catálogo incompatível'; end if;

  if (select count(*) from pilot_lab.implementation_projects where id=any(pair_ids)
        or core_property_id in (d306,a206) or code in ('IMP-00015','IMP-00023')) <> 2
     or (select count(*) from pilot_lab.implementation_projects
         where status='ativo' and operational_status='operacao'
         and ((id=veneto and code='IMP-00015' and core_property_id=a206)
           or (id=ravena and code='IMP-00023' and core_property_id=d306))) <> 2
     or exists (select from pilot_lab.implementation_projects where core_property_id=a106)
     or not exists (select from pilot_lab.implementation_projects
       where code='IMP-00024' and core_property_id is null and status='em_implantacao'
         and operational_status='implantacao')
     or not exists (select from pilot_lab.implementation_projects
       where code='IMP-00007' and status='prospect' and operational_status='nao_classificado'
         and core_property_id is not null)
  then raise exception 'inversão ou controles divergentes'; end if;

  if (select count(*) from pg_temp.pilot_origin) <> 7
     or (select count(distinct central_reservation_id) from pg_temp.pilot_origin) <> 7
     or (select count(*) from pg_temp.pilot_origin where property_id=a206) <> 3
     or (select count(*) from pg_temp.pilot_origin where property_id=d306) <> 4
     or (select count(*) from pilot_lab.payout_reservations where implementation_id=any(pair_ids)) <> 7
     or (select count(*) from pg_temp.pilot_origin m join pilot_lab.payout_reservations r
         on r.central_reservation_id=m.central_reservation_id
         where m.reviewed and m.reservation_status in ('confirmed','finished','in_progress')
           and not m.is_block and not m.financial_only and not m.finance_excluded
           and m.merged_into_reservation_id is null and m.checkin_date=r.checkin_date
           and m.checkout_date=r.checkout_date and r.checkout_date>r.checkin_date
           and ((m.property_id=a206 and r.implementation_id=veneto)
             or (m.property_id=d306 and r.implementation_id=ravena))) <> 7
  then raise exception 'origem da reserva inconclusiva'; end if;

  -- Mesmo um participante secundário pode ter acesso próprio pelo caminho legado.
  -- O laboratório não decide copropriedade, nem corrige partes pelo cadastro da ficha.
  if exists (select from pilot_lab.implementation_projects p where p.id=any(pair_ids)
      and (p.owner_id is null or exists (select from pilot_lab.implementation_owners o
        where o.implementation_id=p.id and (o.owner_id is distinct from p.owner_id
          or o.role is distinct from 'proprietario')) or
        (select count(*) from pilot_lab.implementation_owners o where o.implementation_id=p.id)>1))
  then raise exception 'participação exige conferência independente'; end if;

  -- Nem uma referência legada, manual, já liquidada ou publicada pode mudar.
  if exists (select from pilot_lab.payout_reservations where implementation_id=any(pair_ids)
      and (cardinality(manual_amounts)<>0 or cardinality(missing_amounts)<>0
        or owner_direct_cents<>0 or notes is not null or payout_flow<>'stayo'))
    or exists (select from pilot_lab.payout_reservation_adjustments a
      join pilot_lab.payout_reservations r on r.id=a.reservation_id
      where a.implementation_id=any(pair_ids) or r.implementation_id=any(pair_ids))
    or exists (select from pilot_lab.op_reservation_preparation x
      join pilot_lab.payout_reservations r on r.id=x.reservation_id where r.implementation_id=any(pair_ids))
    or exists (select from pilot_lab.payout_transfers where implementation_id=any(pair_ids))
    or exists (select from (
        select implementation_id,snapshot from pilot_lab.payout_payment_requests
        union all select implementation_id,snapshot from pilot_lab.owner_workspace_links
      ) d where d.implementation_id=any(pair_ids) or exists (
        select from pilot_lab.payout_reservations r where r.implementation_id=any(pair_ids)
          and (strpos(lower(d.snapshot::text),r.id::text)>0
            or strpos(lower(d.snapshot::text),r.central_reservation_id::text)>0)))
    or exists (select from pilot_lab.owner_portal_invitations where implementation_id=any(pair_ids))
    or exists (select from pilot_lab.owner_portal_accounts where owner_id in (
      select owner_id from pilot_lab.implementation_projects where id=any(pair_ids)
      union select owner_id from pilot_lab.implementation_owners where implementation_id=any(pair_ids)))
  then raise exception 'histórico ou acesso protegido'; end if;

  -- As duas avulsas de C1.3 não têm origem demonstrada. Mesmo um documento
  -- depois vinculado a outra ficha não comprova a origem na data da emissão.
  -- O laboratório sem prova independente retém qualquer snapshot de cobrança.
  if exists (select from pilot_lab.stayo_charges c where c.implementation_id=any(pair_ids)
           or c.implementation_id is null or c.snapshot is not null or c.paid_at is not null
           or exists (select from pilot_lab.stayo_charge_payments where charge_id=c.id))
  then raise exception 'cobrança exige prova de origem'; end if;

  if (select count(*) from pilot_lab.op_tasks where implementation_id=any(pair_ids)) <> 5
    or (select count(*) from pilot_lab.op_tasks t join pilot_lab.payout_reservations r
          on r.id=t.payout_reservation_id and r.implementation_id=any(pair_ids)) <> 5
    or (select count(*) from pilot_lab.op_tasks t join pilot_lab.payout_reservations r
        on r.id=t.payout_reservation_id and r.implementation_id=t.implementation_id
        where t.implementation_id=any(pair_ids) and t.kind='limpeza' and t.status='pendente'
          and t.due_date=r.checkout_date and not t.cleaning_date_override
          and t.started_at is null and t.completed_at is null and t.scheduled_time is null
          and t.responsible_name is null and t.guidance is null and t.checklist_template_id is null) <> 5
    or exists (select from pilot_lab.op_tasks t where t.implementation_id=any(pair_ids) and (
      exists (select from pilot_lab.op_task_team where task_id=t.id)
      or exists (select from pilot_lab.op_task_checklist where task_id=t.id)
      or exists (select from pilot_lab.op_expenses where task_id=t.id)))
    or exists (select from pilot_lab.op_expenses where implementation_id=any(pair_ids))
  then raise exception 'rotina ou dependência divergente'; end if;

  if (select count(*) from pilot_lab.property_expenses where implementation_id=any(pair_ids)) <> 2
    or (select count(distinct implementation_id) from pilot_lab.property_expenses
      where implementation_id=any(pair_ids) and charged_to_owner and extract(month from occurred_on)=11) <> 2
  then raise exception 'despesas exigem nova revisão'; end if;
  if previous.source_revision is distinct from approval.source_revision
    or previous.local_revision is distinct from approval.local_revision
  then raise exception 'revisão obsoleta'; end if;

  -- 0082 veda ativação sem imóvel. O fixture mantém as duas fichas já ativas.
  -- Único nulo transitório em uma transação, nunca valor falso nem índice removido.
  update pilot_lab.implementation_projects set core_property_id=null
    where id=veneto and core_property_id=a206;
  if not found then raise exception 'estado inicial mudou'; end if;
  update pilot_lab.implementation_projects set core_property_id=a206
    where id=ravena and core_property_id=d306;
  if not found then raise exception 'destino A206 mudou'; end if;
  update pilot_lab.implementation_projects set core_property_id=d306
    where id=veneto and core_property_id is null;
  if not found then raise exception 'destino D306 mudou'; end if;

  -- O gatilho 0109 acompanha a FK da reserva, preservando tarefas existentes.
  update pilot_lab.payout_reservations r set implementation_id=p.id
    from pg_temp.pilot_origin m
    join pilot_lab.implementation_projects p on p.core_property_id=m.property_id
    where r.central_reservation_id=m.central_reservation_id and r.implementation_id=any(pair_ids)
      and p.id=any(pair_ids) and r.implementation_id<>p.id;
  get diagnostics affected = row_count;
  if affected<>7 then raise exception 'quantidade de reservas inesperada'; end if;

  select * into strict current_state from pg_temp.pilot_state;
  if current_state.protected_rows is distinct from previous.protected_rows
    or (select count(*) from pilot_lab.implementation_projects where
        (id=veneto and core_property_id=d306) or (id=ravena and core_property_id=a206))<>2
    or (select count(*) from pg_temp.pilot_origin m
         join pilot_lab.payout_reservations r on r.central_reservation_id=m.central_reservation_id
         join pilot_lab.implementation_projects p on p.id=r.implementation_id
         where p.core_property_id=m.property_id and p.id=any(pair_ids))<>7
    or (select count(*) from pilot_lab.op_tasks t join pilot_lab.payout_reservations r
         on r.id=t.payout_reservation_id and r.implementation_id=t.implementation_id
         where t.implementation_id=any(pair_ids) and t.due_date=r.checkout_date)<>5
  then raise exception 'pós-conferência falhou'; end if;
  insert into pilot_lab.audit_logs(event,entity_type,request_id,metadata)
    values ('pilot_lab.reconciled','synthetic_portfolio',approval.run_id::text,
      jsonb_build_object('projects',2,'reservations',affected,'pending_cleanings',5,
        'expenses_for_review',2,'finance_released',false,'source_revision',approval.source_revision,
        'before',previous.local_revision,'after',current_state.local_revision));
end $pilot$;
