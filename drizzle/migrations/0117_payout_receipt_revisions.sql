-- O canal pode ter pago uma parte da cota do proprietário antes da mudança
-- para repasse pela Stayo. O histórico abaixo não é uma baixa da Stayo.
create table public.payout_receipt_revisions (
  central_reservation_id uuid not null,
  revision integer not null check (revision > 0),
  reservation_id uuid not null,
  reservation_updated_at timestamptz not null,
  implementation_id uuid not null references public.implementation_projects(id),
  competence text not null check (competence ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  owner_id uuid not null,
  core_property_id uuid not null,
  administration_fee numeric not null check (administration_fee between 0 and 100),
  payout_mode text not null,
  gross_cents bigint not null,
  cleaning_cents bigint not null,
  platform_fee_cents bigint not null,
  received_cents bigint not null check (received_cents >= 0),
  reason text not null check (length(btrim(reason)) between 10 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (central_reservation_id,revision)
);
create index payout_receipt_reservation on public.payout_receipt_revisions(reservation_id);
alter table public.payout_receipt_revisions enable row level security;
revoke all on public.payout_receipt_revisions from public,anon,authenticated,service_role;
grant select on public.payout_receipt_revisions to authenticated;
-- A sincronização só verifica a existência de histórico antes de remover cancelamentos.
grant select (reservation_id) on public.payout_receipt_revisions to service_role;
create policy payout_receipt_finance_read on public.payout_receipt_revisions
  for select to authenticated using(public.has_admin_role('super_admin','admin','finance'));

-- Mesma base e mesmo arredondamento de reservationSplit. A parcela já recebida
-- é deduzida após a administração, nunca como desconto no bruto da hospedagem.
create function public.payout_contract_owner_cents(
  _gross bigint, _cleaning bigint, _fee bigint, _notes text, _pct numeric
) returns bigint language plpgsql immutable set search_path='' as $$
declare
  markers text[];
  base bigint;
begin
  if position('[admin-pct:' in coalesce(_notes,''))>0 then
    select array_agg(m[1]) into markers from regexp_matches(_notes,'\[admin-pct:([^]]*)\]','g') m;
    if cardinality(markers) is distinct from 1 or markers[1] !~ '^[0-9]+([.][0-9]+)?$'
      then raise exception 'Percentual inválido'; end if;
    _pct:=markers[1]::numeric;
  end if;
  if _pct is null or _pct not between 0 and 100
    then raise exception 'Confira a taxa de administração'; end if;
  base:=greatest(0,_gross-_cleaning-
    case when position('[fee-netted]' in coalesce(_notes,''))>0 then 0 else _fee end);
  return base-round(base*_pct/100);
end $$;
revoke all on function public.payout_contract_owner_cents(bigint,bigint,bigint,text,numeric)
  from public,anon,authenticated,service_role;

create function public.admin_record_payout_receipt(
  _implementation_id uuid, _competence text, _reservation_id uuid, _updated_at timestamptz,
  _revision integer, _amount_cents bigint, _confirm_cents bigint, _reason text
) returns integer language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  pr public.implementation_projects;
  src public.payout_reservations;
  pct numeric;
  mode text;
  latest integer;
begin
  if actor is null or public.has_admin_role('super_admin','admin','finance') is not true
    then raise exception 'Acesso financeiro restrito'; end if;
  if _implementation_id is null or _reservation_id is null or _updated_at is null
    or _competence is null or _competence !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    or _revision is null or _revision<0
    or _amount_cents is null or _amount_cents not between 0 and 9007199254740991
    or _confirm_cents is distinct from _amount_cents
    or _reason is null or length(btrim(_reason)) not between 10 and 300 or _reason !~ '[^[:space:]]'
    then raise exception 'Confira a referência, o valor, a confirmação e o motivo'; end if;

  -- Serializa a edição com a preparação e a baixa de Pix e com os demais ajustes.
  perform pg_advisory_xact_lock(hashtextextended(_implementation_id::text||_competence,0));
  select * into pr from public.implementation_projects where id=_implementation_id
    and status='ativo' and owner_id is not null and core_property_id is not null for update;
  if not found then raise exception 'Confira o imóvel ativo, o vínculo e o proprietário'; end if;
  if exists (select 1 from public.payout_transfers
             where implementation_id=_implementation_id and competence=_competence)
    or exists (select 1 from public.payout_payment_requests
               where implementation_id=_implementation_id and competence=_competence
                 and (transfer_id is not null or expires_at>=now()))
    then raise exception 'Mês com repasse registrado ou Pix em aberto'; end if;

  select c.administration_fee,c.payout_mode into pct,mode
    from public.implementation_contract_conditions c where c.implementation_id=_implementation_id for share;
  if pct is null or pct not between 0 and 100 or mode is null
    then raise exception 'Confira a taxa de administração e a modalidade da ficha'; end if;
  select * into src from public.payout_reservations r where r.id=_reservation_id
    and r.implementation_id=_implementation_id and r.updated_at=_updated_at
    and to_char(r.checkin_date,'YYYY-MM')=_competence
    and r.central_reservation_id is not null and r.payout_flow='stayo' and r.owner_direct_cents=0
    and not (r.channel='airbnb' and mode='platform_auto')
    and not ('owner_direct'=any(r.manual_amounts))
    and r.missing_amounts <@ array['identity_pending']::text[]
    and position('[finance-contract:finance-v1.2.0-2026-12-08]' in r.notes)>0
    and position('[statement-excluded]' in r.notes)=0
    and not exists (select 1 from public.payout_current_items i
                    where i.reservation_id=r.id and i.kind in ('cancellation','no_show'))
    for update nowait;
  if not found then raise exception 'Reserva alterada, protegida ou incompatível'; end if;

  select coalesce(max(revision),0) into latest from public.payout_receipt_revisions
    where central_reservation_id=src.central_reservation_id or reservation_id=src.id;
  if latest<>_revision then raise exception 'Recebimento já revisado. Atualize a ficha'; end if;
  if _amount_cents>public.payout_contract_owner_cents(
    src.gross_cents,src.cleaning_cents,src.platform_fee_cents,src.notes,pct)
    then raise exception 'O valor recebido supera a cota do proprietário nesta reserva'; end if;

  insert into public.payout_receipt_revisions(
    central_reservation_id,revision,reservation_id,reservation_updated_at,implementation_id,
    competence,owner_id,core_property_id,administration_fee,payout_mode,gross_cents,
    cleaning_cents,platform_fee_cents,received_cents,reason,created_by
  ) values (
    src.central_reservation_id,latest+1,src.id,src.updated_at,pr.id,
    _competence,pr.owner_id,pr.core_property_id,pct,mode,src.gross_cents,
    src.cleaning_cents,src.platform_fee_cents,_amount_cents,btrim(_reason),actor
  );
  return latest+1;
end $$;
revoke all on function public.admin_record_payout_receipt(uuid,text,uuid,timestamptz,integer,bigint,bigint,text)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_record_payout_receipt(uuid,text,uuid,timestamptz,integer,bigint,bigint,text)
  to authenticated;

-- Lote da 0116 é a primeira declaração de recebimento zero. Nunca pode zerar
-- uma revisão posterior, mesmo quando a reserva já foi reimportada.
create function public.payout_initial_receipt() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.admin_record_payout_receipt(new.implementation_id,new.competence,new.reservation_id,
    new.reservation_updated_at,0,0,0,new.reason);
  return new;
end $$;
revoke all on function public.payout_initial_receipt() from public,anon,authenticated,service_role;
create trigger payout_initial_receipt_guard after insert on public.payout_flow_confirmations
  for each row execute function public.payout_initial_receipt();

-- Não ocultar uma parcela positiva ao substituir a estadia por uma taxa.
create function public.payout_guard_receipt_replacement() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (select d.received_cents from public.payout_receipt_revisions d
      join public.payout_reservations r on r.central_reservation_id=d.central_reservation_id or r.id=d.reservation_id
      where r.id=new.reservation_id order by d.revision desc,d.created_at desc limit 1)>0
    then raise exception 'Concilie o recebimento antes de substituir a reserva por uma taxa'; end if;
  return new;
end $$;
revoke all on function public.payout_guard_receipt_replacement() from public,anon,authenticated,service_role;
create trigger payout_guard_receipt_replacement before insert on public.payout_closing_items
  for each row when (not new.voided and new.kind in ('cancellation','no_show') and new.reservation_id is not null)
  execute function public.payout_guard_receipt_replacement();

-- Mantém a projeção 0114 e acrescenta apenas três campos internos de conciliação.
create or replace view public.payout_statement_rows with (security_invoker=true) as
with items as (select * from public.payout_current_items),
base as (
  select r.*, a.item_id as closing_id, a.revision as closing_revision,
    a.kind as closing_kind,a.report_note as closing_note,a.nights as closing_nights,
    a.reservation_id as closing_source
  from public.payout_reservations r
  left join items a on a.reservation_id=r.id and a.kind='note'
  where public.has_admin_role('super_admin','admin','finance')
    and not exists (select 1 from items x where x.reservation_id=r.id and x.kind in ('no_show','cancellation'))
), projected as (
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
where a.kind<>'note' and public.has_admin_role('super_admin','admin','finance')
)
select r.*,
  case when not state.stale then d.received_cents end
    as closing_received_cents,
  coalesce(d.revision,0) as closing_receipt_revision,
  state.stale as closing_receipt_stale
from projected r
left join public.implementation_projects p on p.id=r.implementation_id
left join public.implementation_contract_conditions c on c.implementation_id=r.implementation_id
left join lateral (
  select h.* from public.payout_receipt_revisions h
  where (r.closing_kind is null or r.closing_kind='note')
    and (h.central_reservation_id=r.central_reservation_id or h.reservation_id=r.id)
  order by h.revision desc,h.created_at desc,h.central_reservation_id limit 1
) d on true
-- Para declarações eventualmente feitas entre a 0116 e a 0117, as revisões
-- individuais prevalecem. Não converter confirmações antigas em novas baixas.
left join lateral (
  select v.* from public.payout_flow_confirmations v
  where d.revision is null and v.reservation_id=r.id and r.central_reservation_id is not null
  order by v.created_at desc,v.id desc limit 1
) legacy on true
cross join lateral (
  select case
    when d.revision is null and legacy.id is null then false
    when p.status is distinct from 'ativo' or p.owner_id is null or c.administration_fee is null
      or p.core_property_id is null or r.payout_flow<>'stayo' or r.owner_direct_cents<>0
      or position('[statement-excluded]' in coalesce(r.notes,''))>0
      or not (r.missing_amounts <@ array['identity_pending']::text[])
      then true
    when d.revision is not null then
      (d.central_reservation_id,d.reservation_id,d.implementation_id,d.competence,d.reservation_updated_at,d.owner_id,
       d.core_property_id,d.administration_fee,d.payout_mode,d.gross_cents,d.cleaning_cents,d.platform_fee_cents)
      is distinct from
      (r.central_reservation_id,r.id,r.implementation_id,to_char(r.checkin_date,'YYYY-MM'),r.updated_at,p.owner_id,
       p.core_property_id,c.administration_fee,c.payout_mode,r.gross_cents,r.cleaning_cents,r.platform_fee_cents)
    else (legacy.implementation_id,legacy.competence,legacy.reservation_updated_at,legacy.owner_id,legacy.core_property_id)
      is distinct from (r.implementation_id,to_char(r.checkin_date,'YYYY-MM'),r.updated_at,p.owner_id,p.core_property_id)
      or (c.updated_at>legacy.created_at) is not false
  end as stale
) state;

-- O snapshot do admin_payout_context já inclui a view completa e sua revisão.
-- A baixa existente revalida o mesmo snapshot. Só o saldo do Pix muda.
CREATE OR REPLACE FUNCTION public.admin_prepare_payout(p_implementation_id uuid,p_competence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v jsonb; r jsonb; amount bigint:=0; share bigint; received bigint;
  request public.payout_payment_requests;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_implementation_id::text||p_competence,0));
  v:=public.admin_payout_context(p_implementation_id,p_competence);
  if v->'recipient' is null or v->'recipient'='null'::jsonb then raise exception 'Cadastre titular e chave Pix'; end if;
  for r in select value from jsonb_array_elements(v->'reservations') loop
    if (r->>'closing_receipt_stale')::boolean then raise exception 'Reconfirme o recebimento da reserva'; end if;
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
      (r->>'payout_flow'='stayo' and (r->>'owner_direct_cents')::bigint<>0) or
      (r->>'central_reservation_id' is not null and position('[finance-contract:finance-v1.2.0-2026-12-08]' in coalesce(r->>'notes',''))=0)
      then raise exception 'Complete os valores financeiros e a conciliação'; end if;
    share:=public.payout_contract_owner_cents(
      (r->>'gross_cents')::bigint,(r->>'cleaning_cents')::bigint,
      (r->>'platform_fee_cents')::bigint,r->>'notes',(v->>'fee')::numeric);
    received:=(r->>'closing_received_cents')::bigint;
    if received is not null and (received<0 or received>share or r->>'payout_flow'<>'stayo'
        or r->>'central_reservation_id' is null or (r->>'owner_direct_cents')::bigint<>0
        or coalesce(r->>'closing_kind','note')<>'note')
      then raise exception 'Confira os valores já recebidos pelo proprietário'; end if;
    if r->>'payout_flow'='stayo' then
      amount:=amount+share-coalesce(received,0);
    end if;
  end loop;
  amount:=amount-coalesce((select sum((e->>'amount_cents')::bigint) from jsonb_array_elements(v->'expenses') e where (e->>'charged_to_owner')::boolean),0)
    -coalesce((select sum((t->>'amount_cents')::bigint) from jsonb_array_elements(v->'transfers') t),0);
  if amount<=0 then raise exception 'Não há saldo a repassar'; end if;
  insert into public.payout_payment_requests(implementation_id,competence,amount_cents,snapshot,fingerprint,created_by)
    values(p_implementation_id,p_competence,amount,v,md5(v::text),auth.uid()) returning * into request;
  return to_jsonb(request);
end $$;
