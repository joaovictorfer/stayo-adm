-- Um zero em revisão é um valor de origem que exige confirmação explícita.
-- Não inferir essa confirmação para registros antigos nem quitar outras pendências.
create or replace function public.admin_adjust_payout_amounts(
  _reservation_id uuid, _amounts jsonb, _confirm_amounts jsonb, _reason text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  project_id uuid;
  month_key text;
  initial_version timestamptz;
  r public.payout_reservations%rowtype;
  who text;
  k text;
  v bigint;
  prev bigint;
  was_missing boolean;
  needs_classification boolean;
  n int := 0;
begin
  if actor is null or public.has_admin_role('super_admin','admin','finance') is not true then
    raise exception 'Sem permissão para ajustar valores de repasse';
  end if;
  if _reason is null or length(btrim(_reason)) not between 5 and 500
    or _reason !~ '[^[:space:]]' then
    raise exception 'Informe o motivo do ajuste entre 5 e 500 caracteres';
  end if;
  if jsonb_typeof(_amounts) is distinct from 'object' or _amounts = '{}'::jsonb then
    raise exception 'Nenhum valor informado';
  end if;
  if _confirm_amounts is distinct from _amounts then
    raise exception 'A confirmação não confere com os valores digitados';
  end if;

  -- Mesma ordem e chave de competência do fechamento e da preparação do Pix.
  select implementation_id, to_char(checkin_date,'YYYY-MM'), updated_at
    into project_id, month_key, initial_version
    from public.payout_reservations where id=_reservation_id;
  if not found then raise exception 'Reserva não encontrada'; end if;
  perform pg_advisory_xact_lock(hashtextextended(project_id::text||month_key,0));
  if exists (select 1 from public.payout_transfers
             where implementation_id=project_id and competence=month_key)
    or exists (select 1 from public.payout_payment_requests
               where implementation_id=project_id and competence=month_key
                 and (transfer_id is not null or expires_at>=now())) then
    raise exception 'Mês com repasse registrado ou Pix em aberto';
  end if;

  -- A importação pode manter a linha bloqueada enquanto espera pela competência.
  select * into r from public.payout_reservations
    where id=_reservation_id and implementation_id=project_id
      and to_char(checkin_date,'YYYY-MM')=month_key and updated_at=initial_version
    for update nowait;
  if not found then raise exception 'A reserva mudou. Atualize a ficha'; end if;
  select full_name into who from public.admin_profiles where id=actor;

  for k in select jsonb_object_keys(_amounts) loop
    if k not in ('gross','cleaning','platform_fee','owner_direct') then
      raise exception 'Campo de ajuste inválido';
    end if;
    if k='owner_direct' and r.payout_flow<>'platform_auto' then
      raise exception 'Recebimento direto só vale para repasse pela plataforma';
    end if;
    if jsonb_typeof(_amounts->k) is distinct from 'number'
      or (_amounts->>k) !~ '^[0-9]{1,9}$' then
      raise exception 'Valor inválido. Informe centavos inteiros';
    end if;
    v := (_amounts->>k)::bigint;
    if v not between 0 and 100000000 then raise exception 'Valor fora do limite'; end if;

    was_missing := k=any(r.missing_amounts);
    needs_classification := k in ('cleaning','platform_fee')
      and ('classify:'||k)=any(r.missing_amounts);
    prev := case k when 'gross' then r.gross_cents when 'cleaning' then r.cleaning_cents
      when 'platform_fee' then r.platform_fee_cents else r.owner_direct_cents end;
    if not was_missing and not needs_classification and prev=v then continue; end if;

    -- O histórico mantém 0 como valor anterior quando faltava só a classificação.
    insert into public.payout_reservation_adjustments(
      reservation_id, implementation_id, reservation_code, competence, field,
      previous_cents, previous_missing, new_cents, reason, created_by, created_by_name
    ) values (
      r.id, project_id, r.reservation_code, month_key, k,
      case when was_missing then null else prev end, was_missing, v, btrim(_reason), actor, who
    );
    case k
      when 'gross' then r.gross_cents := v;
      when 'cleaning' then r.cleaning_cents := v;
      when 'platform_fee' then r.platform_fee_cents := v;
      when 'owner_direct' then r.owner_direct_cents := v;
    end case;
    r.missing_amounts := array_remove(r.missing_amounts,k);
    if needs_classification then
      r.missing_amounts := array_remove(r.missing_amounts,'classify:'||k);
    end if;
    if not (k=any(r.manual_amounts)) then
      r.manual_amounts := array_append(r.manual_amounts,k);
    end if;
    n := n+1;
  end loop;

  if n>0 then
    update public.payout_reservations set
      gross_cents=r.gross_cents, cleaning_cents=r.cleaning_cents,
      platform_fee_cents=r.platform_fee_cents, owner_direct_cents=r.owner_direct_cents,
      missing_amounts=r.missing_amounts, manual_amounts=r.manual_amounts, updated_at=clock_timestamp()
      where id=_reservation_id;
  end if;
  return jsonb_build_object('changed',n);
end $$;
-- CREATE OR REPLACE preserva os privilégios atuais da função existente.
