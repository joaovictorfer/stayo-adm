-- Acompanhar reservas de uma ficha vinculada não altera sua etapa, situação
-- operacional, contrato, autorização de Pix ou qualquer valor de repasse.
create table public.payout_sync_enrollments (
  implementation_id uuid primary key references public.implementation_projects(id) on delete cascade,
  core_property_id uuid not null,
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);
create unique index payout_sync_one_enabled_per_property
  on public.payout_sync_enrollments(core_property_id) where enabled;

-- O histórico retém os identificadores originais mesmo se a ficha for retirada.
-- Nenhum papel da API pode escrever, corrigir ou apagar os eventos diretamente.
create table public.payout_sync_enrollment_events (
  id uuid primary key default gen_random_uuid(),
  implementation_id uuid not null,
  core_property_id uuid not null,
  enabled boolean not null,
  created_at timestamptz not null default now(),
  created_by uuid not null
);
create index payout_sync_enrollment_events_by_project
  on public.payout_sync_enrollment_events(implementation_id, created_at desc);

alter table public.payout_sync_enrollments enable row level security;
alter table public.payout_sync_enrollment_events enable row level security;
revoke all on public.payout_sync_enrollments, public.payout_sync_enrollment_events
  from public, anon, authenticated, service_role;
grant select on public.payout_sync_enrollments, public.payout_sync_enrollment_events to authenticated;
grant select (implementation_id, core_property_id, enabled) on public.payout_sync_enrollments to service_role;
create policy payout_sync_enrollments_finance_read on public.payout_sync_enrollments
  for select to authenticated using (public.has_admin_role('super_admin','admin','finance'));
create policy payout_sync_events_finance_read on public.payout_sync_enrollment_events
  for select to authenticated using (public.has_admin_role('super_admin','admin','finance'));
create policy payout_sync_enrollments_job_read on public.payout_sync_enrollments
  for select to service_role using (true);

create function public.admin_set_payout_sync(
  _implementation_id uuid, _core_property_id uuid, _enabled boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  linked_id uuid;
  project_status text;
  operation text;
  previous public.payout_sync_enrollments;
  changed_at timestamptz;
begin
  if actor is null or public.has_admin_role('super_admin','admin','finance') is not true then
    raise exception 'Acesso financeiro restrito';
  end if;
  if _implementation_id is null or _core_property_id is null or _enabled is null then
    raise exception 'Confira a ficha, o vínculo com o Guia e a opção de acompanhamento';
  end if;

  -- Serializa adesões do mesmo imóvel. O lock da ficha e o índice exclusivo
  -- implementation_projects_core_property_unique protegem a leitura do vínculo.
  perform pg_advisory_xact_lock(hashtextextended('payout_sync:' || _core_property_id::text, 0));
  select p.core_property_id, p.status, p.operational_status
    into linked_id, project_status, operation
    from public.implementation_projects p where p.id = _implementation_id for update;
  if not found then raise exception 'Ficha inexistente'; end if;
  select e.* into previous from public.payout_sync_enrollments e
    where e.implementation_id = _implementation_id for update;

  if _enabled then
    if linked_id is distinct from _core_property_id or exists (
      select 1 from public.implementation_projects p
      where p.core_property_id = _core_property_id and p.id <> _implementation_id
    ) then raise exception 'Confira o vínculo exclusivo do imóvel com o Guia'; end if;
    if project_status in ('ativo','cancelado','nao_convertido','pausado') or operation = 'operacao' then
      raise exception 'A situação da ficha não permite adesão manual';
    end if;
    if (previous.enabled and previous.core_property_id <> _core_property_id) or exists (
      select 1 from public.payout_sync_enrollments e
      where e.core_property_id = _core_property_id and e.enabled and e.implementation_id <> _implementation_id
    ) then raise exception 'Desative a adesão do vínculo anterior antes de prosseguir'; end if;
    if previous.enabled then return true; end if;
  else
    -- Uma mudança de vínculo não deve impedir a retirada da adesão anterior.
    -- O UUID informado deve ser o da autorização que está sendo retirada.
    if previous.core_property_id is distinct from _core_property_id then
      raise exception 'Confira o vínculo da adesão original';
    end if;
    if not previous.enabled then return false; end if;
  end if;

  changed_at := clock_timestamp();
  insert into public.payout_sync_enrollments
    (implementation_id, core_property_id, enabled, updated_at, updated_by)
    values (_implementation_id, _core_property_id, _enabled, changed_at, actor)
    on conflict (implementation_id) do update
      set core_property_id = excluded.core_property_id, enabled = excluded.enabled,
          updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.payout_sync_enrollment_events
    (implementation_id, core_property_id, enabled, created_at, created_by)
    values (_implementation_id, _core_property_id, _enabled, changed_at, actor);
  return _enabled;
end $$;
revoke all on function public.admin_set_payout_sync(uuid,uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_set_payout_sync(uuid,uuid,boolean) to authenticated;

-- Somente totais globais, sem identificadores de hóspedes, mensagens de erro
-- ou respostas de origem. Uma execução interrompida permanece visível em curso.
create table public.payout_sync_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','success','partial','failed')),
  properties integer not null default 0 check (properties >= 0),
  failed_properties integer not null default 0 check (failed_properties >= 0),
  imported integer not null default 0 check (imported >= 0),
  updated integer not null default 0 check (updated >= 0),
  failed integer not null default 0 check (failed >= 0),
  check ((status = 'running') = (finished_at is null))
);
create index payout_sync_runs_recent on public.payout_sync_runs(started_at desc);
alter table public.payout_sync_runs enable row level security;
revoke all on public.payout_sync_runs from public, anon, authenticated, service_role;
grant select on public.payout_sync_runs to authenticated;
grant insert, select (id), update (finished_at, status, properties, failed_properties, imported, updated, failed)
  on public.payout_sync_runs to service_role;
create policy payout_sync_runs_finance_read on public.payout_sync_runs
  for select to authenticated using (public.has_admin_role('super_admin','admin','finance'));
create policy payout_sync_runs_job_read on public.payout_sync_runs
  for select to service_role using (true);
create policy payout_sync_runs_job_insert on public.payout_sync_runs
  for insert to service_role with check (true);
create policy payout_sync_runs_job_update on public.payout_sync_runs
  for update to service_role using (true) with check (true);
