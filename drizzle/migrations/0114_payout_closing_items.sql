-- Financial revisions only. The cleaning calendar still reads payout_reservations.
create table public.payout_closing_items (
  item_id uuid not null,
  revision integer not null check (revision > 0),
  implementation_id uuid not null references public.implementation_projects(id),
  reservation_id uuid references public.payout_reservations(id),
  reservation_code text not null check (length(reservation_code) between 1 and 100),
  occurred_on date not null,
  kind text not null check (kind in ('note','extension','extra','cancellation','no_show')),
  nights integer not null check (nights between 0 and 365),
  amount_cents bigint not null check (amount_cents between 0 and 100000000),
  admin_pct numeric(5,2) not null check (admin_pct between 0 and 100),
  report_note text not null check (length(report_note)<=240),
  reason text not null check (length(reason) between 5 and 500),
  voided boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (item_id,revision),
  check ((kind='extension')=(nights>0)),
  check ((kind='note')=(amount_cents=0)),
  check (kind in ('cancellation','no_show') or reservation_id is not null)
);
create index payout_closing_by_property on public.payout_closing_items(implementation_id,occurred_on);
create index payout_closing_by_reservation on public.payout_closing_items(reservation_id);
alter table public.payout_closing_items enable row level security;
revoke all on public.payout_closing_items from public,anon,authenticated;
grant select on public.payout_closing_items to authenticated, service_role;
create policy closing_finance_read on public.payout_closing_items for select to authenticated
 using(public.has_admin_role('super_admin','admin','finance'));

create view public.payout_current_items with (security_invoker=true) as
select * from (
  select distinct on (item_id) * from public.payout_closing_items order by item_id,revision desc
) latest where not voided;
revoke all on public.payout_current_items from public,anon,authenticated;
grant select on public.payout_current_items to authenticated;

-- The caller supplies an idempotency key and the revision seen when editing.
create function public.admin_save_payout_item(
 p_item_id uuid, p_revision integer, p_project uuid, p_source uuid, p_code text,
 p_date date, p_kind text, p_nights integer, p_cents bigint, p_pct numeric,
 p_note text, p_reason text, p_void boolean, p_confirm_cents bigint
) returns integer language plpgsql security definer set search_path='' as $$
declare
  prior public.payout_closing_items;
  src public.payout_reservations;
  v_month text:=to_char(p_date,'YYYY-MM');
  v_code text:=upper(btrim(p_code));
begin
  if auth.uid() is null or public.has_admin_role('super_admin','admin','finance') is not true
    then raise exception 'Acesso financeiro restrito'; end if;
  if p_cents is distinct from p_confirm_cents or p_pct is distinct from round(p_pct,2)
    or p_revision is null or p_item_id is null or p_date is null or p_void is null
    then raise exception 'Confira os valores e a referência'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text||v_month,0));
  if p_source is null then
    perform pg_advisory_xact_lock(hashtextextended('closing-code:'||v_code,0));
  end if;
  perform 1 from public.implementation_projects where id=p_project and core_property_id is not null for update;
  if not found then raise exception 'Ficha não vinculada'; end if;
  if exists(select 1 from public.payout_transfers where implementation_id=p_project and competence=v_month)
    then raise exception 'Mês com repasse registrado'; end if;
  select * into prior from public.payout_closing_items where item_id=p_item_id order by revision desc limit 1;
  if coalesce(prior.revision,0)<>p_revision or prior.voided or (p_revision=0 and p_void)
    or (p_revision>0 and (prior.implementation_id<>p_project or prior.reservation_id is distinct from p_source
      or prior.occurred_on<>p_date or prior.kind<>p_kind or prior.reservation_code is distinct from v_code))
    then raise exception 'Lançamento alterado. Atualize o fechamento'; end if;
  if p_source is not null then
    select * into src from public.payout_reservations where id=p_source and implementation_id=p_project for update;
    if not found or (not p_void and (src.checkin_date<>p_date or
        upper(coalesce(nullif(btrim(src.reservation_code),''),src.id::text)) is distinct from v_code))
      then raise exception 'Confira a reserva de origem'; end if;
    if not p_void and p_kind in ('no_show','cancellation') and
      (src.owner_direct_cents>0 or src.payout_flow='platform_auto' or cardinality(src.missing_amounts)>0
       or position('[statement-excluded]' in coalesce(src.notes,''))>0)
      then raise exception 'Concilie o pagamento direto e as pendências antes de substituir a hospedagem'; end if;
  elsif not p_void and (v_code !~ '^[A-Z0-9][A-Z0-9._/-]{1,99}$' or exists(
      select 1 from public.payout_reservations where upper(btrim(reservation_code))=v_code))
    then raise exception 'Confira o código ou lance a taxa diretamente na reserva existente'; end if;
  if not p_void and exists(
    select 1 from public.payout_current_items a where a.item_id<>p_item_id
    and (a.reservation_id=p_source or (a.reservation_id is null and a.reservation_code=v_code))
    and ((a.kind='note' and p_kind='note') or a.kind in ('no_show','cancellation')
      or p_kind in ('no_show','cancellation') or
      (a.kind=p_kind and a.amount_cents=p_cents and a.nights=p_nights and a.report_note=btrim(p_note))))
    then raise exception 'Lançamento duplicado ou incompatível. Revise o anterior'; end if;
  if p_kind='note' and not p_void and nullif(btrim(p_note),'') is null
    then raise exception 'Preencha a observação'; end if;
  insert into public.payout_closing_items(item_id,revision,implementation_id,reservation_id,
    reservation_code,occurred_on,kind,nights,amount_cents,admin_pct,report_note,reason,voided,created_by)
  values(p_item_id,p_revision+1,p_project,p_source,v_code,p_date,p_kind,p_nights,p_cents,p_pct,
    btrim(p_note),btrim(p_reason),p_void,auth.uid());
  return p_revision+1;
end $$;
revoke all on function public.admin_save_payout_item(uuid,integer,uuid,uuid,text,date,text,integer,bigint,numeric,text,text,boolean,bigint) from public,anon;
grant execute on function public.admin_save_payout_item(uuid,integer,uuid,uuid,text,date,text,integer,bigint,numeric,text,text,boolean,bigint) to authenticated;

-- A note never goes into notes, which contains reserved reconciliation markers.
-- The projection has no operational writes, no comment with the private reason and no calendar triggers.
create view public.payout_statement_rows with (security_invoker=true) as
with items as (select * from public.payout_current_items),
base as (
  select r.*, a.item_id as closing_id, a.revision as closing_revision,
    a.kind as closing_kind,a.report_note as closing_note,a.nights as closing_nights,
    a.reservation_id as closing_source
  from public.payout_reservations r
  left join items a on a.reservation_id=r.id and a.kind='note'
  where public.has_admin_role('super_admin','admin','finance')
    and not exists (select 1 from items x where x.reservation_id=r.id and x.kind in ('no_show','cancellation'))
)
select * from base
union all
select v.*, a.item_id, a.revision, a.kind, a.report_note, a.nights, a.reservation_id
from items a left join public.payout_reservations r on r.id=a.reservation_id
cross join lateral jsonb_populate_record(null::public.payout_reservations,jsonb_build_object(
  'id',a.item_id,'implementation_id',a.implementation_id,'reservation_code',a.reservation_code,
  'channel','direta','payout_flow','stayo',
  'guest_name',case a.kind when 'extension' then 'Prorrogação · '||a.nights||' diária(s)'
    when 'extra' then 'Extra da hospedagem' when 'no_show' then 'Não comparecimento'
    else 'Taxa de cancelamento' end || ' · ' || a.reservation_code,
  'checkin_date',a.occurred_on,'checkout_date',a.occurred_on,
  'gross_cents',a.amount_cents,'platform_fee_cents',0,'cleaning_cents',0,'owner_direct_cents',0,
  'notes','[admin-pct:'||a.admin_pct||']','manual_amounts','[]'::jsonb,
  'missing_amounts',case
    when a.reservation_id is null and exists(select 1 from public.payout_reservations other
      where upper(btrim(other.reservation_code))=a.reservation_code)
      then '["inconsistent"]'::jsonb
    when a.reservation_id is not null and (r.id is null or r.implementation_id<>a.implementation_id
      or r.checkin_date<>a.occurred_on or position('[statement-excluded]' in coalesce(r.notes,''))>0
      or (a.kind in ('no_show','cancellation') and (r.owner_direct_cents>0 or r.payout_flow='platform_auto' or cardinality(r.missing_amounts)>0))
      or r.missing_amounts && array['central_cancelled_or_blocked','receivable_unavailable'])
      then '["inconsistent"]'::jsonb else '[]'::jsonb end,
  'created_by',a.created_by,'created_at',a.created_at,'updated_at',a.created_at
)) v
where a.kind<>'note' and public.has_admin_role('super_admin','admin','finance');
revoke all on public.payout_statement_rows from public,anon,authenticated;
grant select on public.payout_statement_rows to authenticated;

-- The calendar still needs reads. It has no reason to change payout amounts.
create policy operations_keep_reservation_reads on public.payout_reservations for select to authenticated
 using(public.has_admin_role('operations'));
alter policy "finance admins manage payout reservations" on public.payout_reservations
 using(public.has_admin_role('super_admin','admin','finance'))
 with check(public.has_admin_role('super_admin','admin','finance'));

create function public.guard_paid_payout_rows() returns trigger language plpgsql security definer set search_path='' as $$
declare
  x record;
  day_field text:=case when tg_table_name='property_expenses' then 'occurred_on' else 'checkin_date' end;
begin
  for x in select distinct project,month_key from (values
    (case when tg_op<>'INSERT' then old.implementation_id end,
     case when tg_op<>'INSERT' then to_char((to_jsonb(old)->>day_field)::date,'YYYY-MM') end),
    (case when tg_op<>'DELETE' then new.implementation_id end,
     case when tg_op<>'DELETE' then to_char((to_jsonb(new)->>day_field)::date,'YYYY-MM') end)
    ) d(project,month_key) where project is not null order by 1,2
  loop
    perform pg_advisory_xact_lock(hashtextextended(x.project::text||x.month_key,0));
    if exists(select 1 from public.payout_transfers where implementation_id=x.project and competence=x.month_key)
      then raise exception 'Mês com repasse registrado'; end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  if tg_table_name='property_expenses' then return new; end if;
  if tg_op='UPDATE' and (old.implementation_id<>new.implementation_id or old.checkin_date<>new.checkin_date)
    and exists(select 1 from public.payout_current_items where reservation_id=old.id)
    then raise exception 'Concilie os lançamentos antes de mover a reserva'; end if;
  return new;
end $$;
revoke all on function public.guard_paid_payout_rows() from public, anon, authenticated;
create trigger expense_paid_guard before insert or update or delete on public.property_expenses
for each row execute function public.guard_paid_payout_rows();
create trigger payout_paid_guard before insert or update or delete on public.payout_reservations
for each row execute function public.guard_paid_payout_rows();

CREATE OR REPLACE FUNCTION public.admin_payout_context(p_implementation_id uuid,p_competence text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE v jsonb;
BEGIN
 IF public.has_admin_role('super_admin',
  'admin',
  'finance') IS NOT TRUE THEN RAISE EXCEPTION 'Acesso financeiro restrito'; END IF;
 IF p_competence !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Competência inválida'; END IF;
 PERFORM 1 FROM implementation_projects WHERE id=p_implementation_id AND status='ativo' AND core_property_id IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Imóvel não elegível'; END IF;
 SELECT jsonb_build_object('closing_version',2,
  'fee',(SELECT administration_fee FROM implementation_contract_conditions WHERE implementation_id=p_implementation_id),
  'reservations',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM payout_statement_rows r WHERE implementation_id=p_implementation_id AND to_char(checkin_date,
  'YYYY-MM')=p_competence),
  '[]'::jsonb),
  'expenses',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM property_expenses e WHERE implementation_id=p_implementation_id AND to_char(occurred_on,
  'YYYY-MM')=p_competence),
  '[]'::jsonb),
  'transfers',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM payout_transfers t WHERE implementation_id=p_implementation_id AND competence=p_competence),
  '[]'::jsonb),
  'recipient',(SELECT jsonb_build_object('name',coalesce(a.account_holder,o.name),
  'pixType',a.pix_type,
  'pixKey',a.pix_key,
  'city',pr.city) FROM implementation_projects p JOIN owner_records o ON o.id=p.owner_id JOIN owner_payout_accounts a ON a.implementation_id=p.id LEFT JOIN owner_onboarding_profiles pr ON pr.implementation_id=p.id WHERE p.id=p_implementation_id)) INTO v;
 RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_prepare_payout(p_implementation_id uuid,p_competence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v jsonb; r jsonb; amount bigint:=0; base bigint; pct numeric; markers text[];
  request public.payout_payment_requests;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_implementation_id::text||p_competence,0));
  v:=public.admin_payout_context(p_implementation_id,p_competence);
  if v->'recipient' is null or v->'recipient'='null'::jsonb then raise exception 'Cadastre titular e chave Pix'; end if;
  for r in select value from jsonb_array_elements(v->'reservations') loop
    if position('[statement-excluded]' in coalesce(r->>'notes',''))>0 and
      not ((r->'missing_amounts') ?| array['central_cancelled_or_blocked','receivable_unavailable']) then continue; end if;
    if coalesce(r->>'closing_kind','note')='note' and exists(
      select 1 from jsonb_array_elements(v->'reservations') o where o->>'id'<>r->>'id'
      and coalesce(o->>'closing_kind','note')='note'
      and position('[statement-excluded]' in coalesce(o->>'notes',''))=0
      and (o->>'checkin_date')::date<(r->>'checkout_date')::date
      and (r->>'checkin_date')::date<(o->>'checkout_date')::date
    ) then raise exception 'Concilie as reservas sobrepostas'; end if;
    if jsonb_array_length(r->'missing_amounts')>0 or
      lower(btrim(coalesce(r->>'guest_name',''))) in ('','hóspede stays','hospede stays') or
      (r->>'payout_flow'='platform_auto' and (r->>'owner_direct_cents')::bigint<=0) or
      (r->>'central_reservation_id' is not null and position('[finance-contract:finance-v1.2.0-2026-12-08]' in coalesce(r->>'notes',''))=0)
      then raise exception 'Complete os valores financeiros e a conciliação'; end if;
    pct:=(v->>'fee')::numeric;
    if position('[admin-pct:' in coalesce(r->>'notes',''))>0 then
      select array_agg(m[1]) into markers from regexp_matches(r->>'notes','\[admin-pct:([^]]*)\]','g') m;
      if cardinality(markers) is distinct from 1 or markers[1] !~ '^[0-9]+([.][0-9]+)?$'
        then raise exception 'Percentual inválido'; end if;
      pct:=markers[1]::numeric;
    end if;
    if pct is null or pct not between 0 and 100 then raise exception 'Confira a taxa'; end if;
    if r->>'payout_flow'='stayo' then
      base:=greatest(0,(r->>'gross_cents')::bigint-(r->>'cleaning_cents')::bigint-
        case when position('[fee-netted]' in coalesce(r->>'notes',''))>0 then 0 else (r->>'platform_fee_cents')::bigint end);
      amount:=amount+base-round(base*pct/100);
    end if;
  end loop;
  amount:=amount-coalesce((select sum((e->>'amount_cents')::bigint) from jsonb_array_elements(v->'expenses') e where (e->>'charged_to_owner')::boolean),0)
    -coalesce((select sum((t->>'amount_cents')::bigint) from jsonb_array_elements(v->'transfers') t),0);
  if amount<=0 then raise exception 'Não há saldo a repassar'; end if;
  insert into public.payout_payment_requests(implementation_id,competence,amount_cents,snapshot,fingerprint,created_by)
    values(p_implementation_id,p_competence,amount,v,md5(v::text),auth.uid()) returning * into request;
  return to_jsonb(request);
end $$;
