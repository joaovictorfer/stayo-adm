-- Migração de dados manual, restrita ao Stayo Adm. Sem mudança de schema.
-- Executar somente após conferir 01-core-readonly.sql no Guia e a identidade dos projetos.
-- Um único comando transacional. Nenhuma linha fora do conjunto conferido é elegível.
do $reconcile$
declare
  d constant uuid := 'e5c7fbb5-fc64-447a-b2af-01817517c57b'; -- IMP-00015
  a constant uuid := 'aa6bcfe3-daff-48a8-b5da-7968fcb68e50'; -- IMP-00023
  b constant uuid := 'ed4f4ec5-7771-48e0-b69a-8801983b6f6a'; -- IMP-00024
  core_d constant uuid := '828b38a7-9250-48f5-9633-6f11b4183015';
  core_a constant uuid := '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a';
  core_b constant uuid := '179ea1e1-2512-497b-9d3e-05c4c4c15cd8';
  expected constant text := '6fe9573fdf6e26d52fe47220f7d592386f7092a0fb7340175106525c1650bf0e';
  batch constant text := '20261231-imp15-23-24-v1';
  targets jsonb;
  before_reservations jsonb;
  before_tasks jsonb;
  signature text;
  n integer;
begin
  -- Evitar disputa com uma importação, baixa ou início de limpeza. Não aguardar
  -- nem interferir em um trabalho já em andamento.
  lock table public.owner_portal_accounts, public.owner_portal_invitations,
    public.owner_workspace_links, public.portal_visibility_releases,
    public.audit_logs, public.implementation_projects, public.implementation_owners,
    public.payout_reservations, public.payout_transfers, public.payout_payment_requests,
    public.payout_closing_items, public.payout_reservation_adjustments,
    public.op_tasks, public.op_task_team, public.op_task_checklist, public.op_expenses,
    public.op_reservation_preparation in share row exclusive mode nowait;

  if exists(select 1 from public.audit_logs where request_id=batch)
     or (select max(created_at) from drizzle.__drizzle_migrations) is distinct from 1798457912996
     or to_regclass('public.payout_flow_confirmations') is not null
     or to_regclass('public.payout_receipt_revisions') is not null
     or to_regclass('public.payout_sync_enrollments') is not null then
    raise exception 'Lote já executado ou versão do banco diferente. Refaça a revisão.';
  end if;

  if not exists (
    select 1 from public.implementation_projects x
      cross join public.implementation_projects y cross join public.implementation_projects z
    where x.id=d and x.code='IMP-00015' and x.core_property_id=core_a
      and x.nickname='Vêneto D306' and x.unit='306' and x.tower='D - Treviso' and x.status='ativo'
      and y.id=a and y.code='IMP-00023' and y.core_property_id=core_d
      and y.nickname='Ravena A206' and y.unit='A206' and y.tower='A' and y.status='ativo'
      and z.id=b and z.code='IMP-00024' and z.core_property_id=core_b
      and z.nickname='Ravena RV-A106' and z.unit='A106' and z.tower='A' and z.status='em_implantacao'
      and x.core_owner_id is null and y.core_owner_id is null and z.core_owner_id is null
      and x.owner_id=y.owner_id and z.owner_id<>x.owner_id
  ) then raise exception 'As fichas de origem mudaram.'; end if;

  -- Qualquer mudança de titular, participante, papel ou fração exige nova revisão.
  -- A associação adicional da IMP-00015 é preservada, inclusive durante a troca.
  if (select encode(sha256(convert_to(string_agg(concat_ws('|',p.id,p.owner_id,io.owner_id,io.role,io.share_percent),E'\n' order by p.code,io.id),'UTF8')),'hex')
      from public.implementation_projects p left join public.implementation_owners io on io.implementation_id=p.id where p.id in (d,a,b))
       is distinct from 'badc01d5c459b944424ab8d7aadd4da6faf607e70f665cbbd9f4946830417437'
    or exists (select 1 from public.portal_visibility_releases where implementation_id in (d,a,b) and revoked_at is null)
    or exists (select 1 from public.audit_logs where entity_type='owner_calendar_v1'
      and entity_id in (d,a,b,core_d,core_a,core_b))
    or exists (select 1 from public.payout_transfers where implementation_id in (d,a,b))
    or exists (select 1 from public.payout_payment_requests where implementation_id in (d,a,b))
    or exists (select 1 from public.payout_closing_items where implementation_id in (d,a,b))
    or exists (select 1 from public.payout_reservation_adjustments where implementation_id in (d,a,b))
    or exists (select 1 from storage.objects where bucket_id='payout-receipts'
      and split_part(name,'/',1)='statements' and split_part(name,'/',2) in (d::text,a::text,b::text))
    or exists (select 1 from public.owner_portal_accounts oa join public.implementation_projects p
        on p.owner_id=oa.owner_id where p.id in (d,a,b))
    or exists (select 1 from public.owner_workspace_links where implementation_id in (d,a,b))
    or exists (select 1 from public.owner_portal_invitations where implementation_id in (d,a,b)
        and revoked_at is null and expires_at>now()) then
    raise exception 'Repasse, documento, ajuste ou acesso associado. Lote cancelado.';
  end if;

  -- O endereço de destino abaixo só vale para os oito UUIDs do lote oficial.
  -- O resumo do Guia inclui o UUID de cada reserva e do imóvel de destino.
  targets := jsonb_build_object(
    'RSV-00494',d, 'RSV-00546',d, 'RSV-00537',d, 'RSV-00555',d,
    'RSV-00498',a, 'RSV-00575',a,
    'RSV-00545',b, 'RSV-00551',b
  );
  select count(*),
    encode(sha256(convert_to(string_agg(concat_ws('|',r.reservation_code, r.central_reservation_id,
      case (targets->>r.reservation_code)::uuid when d then core_d when a then core_a when b then core_b end,
      to_char(r.checkin_date,'YYYY-MM-DD'), to_char(r.checkout_date,'YYYY-MM-DD'), lower(r.channel)),
      E'\n' order by r.reservation_code), 'UTF8')), 'hex'),
    jsonb_agg(to_jsonb(r)-'updated_at'-'implementation_id' order by r.id)
  into n, signature, before_reservations
  from public.payout_reservations r
  where r.implementation_id in (d,a,b) or targets ? r.reservation_code;
  if n<>8 or signature is distinct from expected or exists (
    select 1 from public.payout_reservations r where targets ? r.reservation_code
    and (r.implementation_id is distinct from
      (case when (targets->>r.reservation_code)::uuid=d then a else d end)
      or r.owner_direct_cents is distinct from 0 or r.payout_flow is distinct from 'stayo'
      or cardinality(r.manual_amounts) is distinct from 0 or r.notes like '%[statement-excluded]%'
      or exists (select 1 from public.op_reservation_preparation x where x.reservation_id=r.id)
      or exists (select 1 from public.payout_reservation_adjustments x where x.reservation_id=r.id)
      or exists (select 1 from public.payout_closing_items x where x.reservation_id=r.id))
  ) then raise exception 'Lote diferente das reservas conferidas no Guia.'; end if;

  select count(*), jsonb_agg(to_jsonb(t)-'updated_at'-'implementation_id' order by t.id)
    into n,before_tasks
  from public.op_tasks t join public.payout_reservations r on r.id=t.payout_reservation_id
  where targets ? r.reservation_code;
  if n<>6 or exists (
    select 1 from public.payout_reservations r left join public.op_tasks t on t.payout_reservation_id=r.id
    where targets ? r.reservation_code and
    (case when r.reservation_code in ('RSV-00494','RSV-00498') then t.id is not null else
      t.id is null or t.implementation_id is distinct from r.implementation_id
      or t.kind is distinct from 'limpeza' or t.status is distinct from 'pendente'
      or t.started_at is not null or t.completed_at is not null
      or t.due_date is distinct from r.checkout_date or t.cleaning_date_override is distinct from false
      or nullif(t.responsible_name,'') is not null
      or exists (select 1 from public.op_task_team x where x.task_id=t.id)
      or exists (select 1 from public.op_task_checklist x where x.task_id=t.id)
      or exists (select 1 from public.op_expenses x where x.task_id=t.id) end)
  ) then raise exception 'As rotinas mudaram. Revise a operação antes de conciliar.'; end if;

  -- O índice parcial é imediato. O vínculo nulo transitório nunca fica visível
  -- fora da transação. Não mudar status, titular, contrato, dinheiro ou permissões.
  update public.implementation_projects set core_property_id=null where id=d and core_property_id=core_a;
  update public.implementation_projects set core_property_id=core_a where id=a and core_property_id=core_d;
  update public.implementation_projects set core_property_id=core_d where id=d and core_property_id is null;
  if (select count(*) from public.implementation_projects
    where (id=d and core_property_id=core_d) or (id=a and core_property_id=core_a)
    or (id=b and core_property_id=core_b))<>3 then raise exception 'Vínculos não confirmados.'; end if;

  -- O trigger op_reservation_routine_sync acompanha as seis limpezas existentes.
  update public.payout_reservations r
    set implementation_id=(targets->>r.reservation_code)::uuid, updated_at=now()
    where r.implementation_id in (d,a) and targets ? r.reservation_code;
  get diagnostics n=row_count;
  if n<>8 or exists(select 1 from public.payout_reservations r where targets ? r.reservation_code
      and r.implementation_id is distinct from (targets->>r.reservation_code)::uuid)
    or before_reservations is distinct from (select jsonb_agg(to_jsonb(r)-'updated_at'-'implementation_id' order by r.id)
      from public.payout_reservations r where r.implementation_id in (d,a,b))
    or before_tasks is distinct from (select jsonb_agg(to_jsonb(t)-'updated_at'-'implementation_id' order by t.id)
      from public.op_tasks t join public.payout_reservations r on t.payout_reservation_id=r.id
      where targets ? r.reservation_code and t.implementation_id=r.implementation_id)
  then raise exception 'Falha nas pós-condições. Nenhuma alteração confirmada.'; end if;

  insert into public.audit_logs(event,entity_type,entity_id,request_id,metadata)
    select 'core.property_reconciled','implementation',p.id,batch,
      jsonb_build_object('previous_property_id',case p.id when d then core_a when a then core_d else core_b end,
      'core_property_id',p.core_property_id, 'bookings',count(r.id), 'routines',count(t.id),
      'source_fingerprint',signature)
    from public.implementation_projects p join public.payout_reservations r on r.implementation_id=p.id
    left join public.op_tasks t on t.payout_reservation_id=r.id
    where p.id in (d,a,b) group by p.id,p.core_property_id;
  get diagnostics n=row_count;
  if n<>3 then raise exception 'Registro de auditoria incompleto.'; end if;
end
$reconcile$;
