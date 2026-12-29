-- Declaração financeira interna por versão da reserva. Não altera a reserva,
-- a identificação do hóspede, o relatório, a agenda ou os pagamentos.
create table public.payout_flow_confirmations (
  id uuid primary key default gen_random_uuid(),
  implementation_id uuid not null references public.implementation_projects(id),
  competence text not null check (competence ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  -- IDs históricos sem cascata nem impedimento à retirada de uma reserva cancelada.
  reservation_id uuid not null,
  reservation_updated_at timestamptz not null,
  owner_id uuid not null,
  core_property_id uuid not null,
  reason text not null check (length(btrim(reason)) between 10 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (implementation_id, competence, reservation_id, reservation_updated_at, owner_id, core_property_id)
);
create index payout_flow_confirmations_by_month on public.payout_flow_confirmations (competence, id);
alter table public.payout_flow_confirmations enable row level security;
revoke all on public.payout_flow_confirmations from public, anon, authenticated, service_role;
grant select on public.payout_flow_confirmations to authenticated;
create policy payout_flow_finance_read on public.payout_flow_confirmations
  for select to authenticated using (public.has_admin_role('super_admin','admin','finance'));

-- O Guia não persiste a situação remota nesta tabela. A conferência só aceita a
-- declaração quando o Guia ainda não indica quem recebeu e os seis campos da
-- chave acima ainda coincidem. Nenhuma outra pendência é dispensada.
create function public.admin_confirm_payout_flow(
  _implementation_id uuid, _competence text, _snapshot jsonb, _reason text
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  project_owner uuid;
  property_id uuid;
  mode text;
  eligible_count integer;
  added_count integer;
begin
  if actor is null or public.has_admin_role('super_admin','admin','finance') is not true then
    raise exception 'Acesso financeiro restrito';
  end if;
  if _implementation_id is null or _competence is null
    or _competence !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    or _reason is null or length(btrim(_reason)) not between 10 and 300
    or _reason !~ '[^[:space:]]'
    or jsonb_typeof(_snapshot) is distinct from 'array' then
    raise exception 'Confira o imóvel, a competência, as reservas e o motivo';
  end if;
  if jsonb_array_length(_snapshot) not between 1 and 100 then
    raise exception 'Selecione entre 1 e 100 reservas';
  end if;
  if exists (
    select 1 from jsonb_array_elements(_snapshot) as s(item)
    where jsonb_typeof(item->'id') is distinct from 'string'
       or jsonb_typeof(item->'updated_at') is distinct from 'string'
       or item <> jsonb_build_object('id',item->'id','updated_at',item->'updated_at')
       or item->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or item->>'updated_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
  ) then
    raise exception 'Identificação ou versão da reserva inválida';
  end if;
  if (select count(distinct (item->>'id')::uuid) from jsonb_array_elements(_snapshot) as s(item))
     <> jsonb_array_length(_snapshot) then
    raise exception 'Há reservas repetidas na seleção';
  end if;

  -- Mesma chave de admin_prepare_payout, admin_finalize_payout e do fechamento.
  perform pg_advisory_xact_lock(hashtextextended(_implementation_id::text || _competence, 0));
  select p.owner_id, p.core_property_id into project_owner, property_id
    from public.implementation_projects p
    where p.id = _implementation_id and p.status = 'ativo'
      and p.owner_id is not null and p.core_property_id is not null
    for update;
  if not found then raise exception 'Confira o imóvel ativo, o titular e o vínculo com o Guia'; end if;
  if exists (select 1 from public.payout_transfers t
             where t.implementation_id = _implementation_id and t.competence = _competence)
    or exists (select 1 from public.payout_payment_requests q
               where q.implementation_id = _implementation_id and q.competence = _competence
                 and (q.transfer_id is not null or q.expires_at >= now())) then
    raise exception 'Mês com repasse registrado ou Pix em aberto';
  end if;
  select c.payout_mode into mode from public.implementation_contract_conditions c
    where c.implementation_id = _implementation_id for share;

  -- NOWAIT evita esperar por uma importação que já bloqueou a linha e aguarda
  -- o mesmo lock de competência. Uma única divergência invalida todo o lote.
  with eligible as materialized (
    select r.id, r.updated_at
    from jsonb_to_recordset(_snapshot) as s(id uuid, updated_at timestamptz)
    join public.payout_reservations r on r.id = s.id and r.updated_at = s.updated_at
    where r.implementation_id = _implementation_id
      and to_char(r.checkin_date,'YYYY-MM') = _competence
      and r.central_reservation_id is not null
      and r.payout_flow = 'stayo' and r.owner_direct_cents = 0
      and (r.channel <> 'airbnb' or mode is distinct from 'platform_auto')
      and not ('owner_direct' = any(r.manual_amounts))
      and r.missing_amounts <@ array['identity_pending']::text[]
      and position('[finance-contract:finance-v1.2.0-2026-12-08]' in r.notes) > 0
      and position('[statement-excluded]' in r.notes) = 0
      and not exists (select 1 from public.payout_current_items x
                      where x.reservation_id = r.id and x.kind in ('no_show','cancellation'))
    order by r.id for update of r nowait
  ), added as (
    insert into public.payout_flow_confirmations
      (implementation_id, competence, reservation_id, reservation_updated_at,
       owner_id, core_property_id, reason, created_by)
    select _implementation_id, _competence, e.id, e.updated_at,
           project_owner, property_id, btrim(_reason), actor
    from eligible e
    where (select count(*) from eligible) = jsonb_array_length(_snapshot)
    on conflict (implementation_id, competence, reservation_id, reservation_updated_at, owner_id, core_property_id)
      do nothing
    returning id
  )
  select (select count(*) from eligible), (select count(*) from added) into eligible_count, added_count;
  if eligible_count <> jsonb_array_length(_snapshot) then
    raise exception 'Reserva alterada, protegida ou incompatível. Atualize o fechamento';
  end if;
  return added_count;
end $$;
revoke all on function public.admin_confirm_payout_flow(uuid,text,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_confirm_payout_flow(uuid,text,jsonb,text) to authenticated;
