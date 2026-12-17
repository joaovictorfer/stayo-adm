-- PROPOSTA isolada do Admin. Fora das migrations. Nenhum acesso é emitido pela instalação.
-- Pré-requisitos de liberação: conferir catálogo, dono técnico das funções, ACLs,
-- RLS, unicidade, carteiras e impacto do gatilho em ambiente autorizado.
-- O executor desta transação deve ter visibilidade integral e não pode ser um
-- papel de aplicação. O navegador nunca chama a RPC, nem mesmo autenticado.
begin;
set local lock_timeout = '3s';
set local search_path = pg_catalog;

-- Somente durante a instalação. A primeira relação também recebe o gatilho
-- de identidade. Na segunda, impedir troca de índice durante a conferência.
lock table public.owner_records in share row exclusive mode;
lock table public.implementation_projects in share update exclusive mode;

-- Uma política que oculte duplicatas inviabiliza a conferência do sujeito.
do $$
begin
  if row_security_active('public.owner_records'::regclass)
     or row_security_active('public.implementation_projects'::regclass)
     or row_security_active('public.admin_profiles'::regclass)
     or current_user in ('anon','authenticated','service_role') then
    raise exception 'Executor sem visibilidade integral ou papel impróprio';
  end if;
  if not exists (select from pg_attribute where attrelid='public.implementation_projects'::regclass
      and attname='operational_status' and atttypid='text'::regtype and attnotnull and not attisdropped) then
    raise exception 'Coluna operacional ausente ou incompatível';
  end if;
end $$;

create schema owner_calendar_private;
revoke all on schema owner_calendar_private from public, anon, authenticated, service_role;

-- Não criar nem reparar índices de negócio aqui. Um count(*) sem duplicatas
-- não cobre um escritor concorrente. Exigir uma única chave UUID imediata,
-- integral ou com o predicado canônico que exclui exclusivamente nulos.
create function owner_calendar_private.keys_ready()
returns boolean language sql stable set search_path = pg_catalog as $$
  select bool_and(exists (
    select from pg_attribute a
    join pg_index i on i.indrelid=a.attrelid
    join pg_opclass op on op.oid=i.indclass[0]
    join pg_am am on am.oid=op.opcmethod
    where a.attrelid=rel and a.attname=col and a.atttypid='uuid'::regtype and not a.attisdropped
      and i.indisunique and i.indimmediate and i.indisvalid and i.indisready and i.indislive
      and i.indnkeyatts=1 and i.indkey[0]=a.attnum and i.indexprs is null
      and am.amname='btree' and op.opcnamespace='pg_catalog'::regnamespace and op.opcname='uuid_ops'
      and (i.indpred is null or pg_get_expr(i.indpred,i.indrelid)=format('(%I IS NOT NULL)',a.attname))
  )) from (values ('public.implementation_projects'::regclass,'core_property_id'),
       ('public.owner_records'::regclass,'core_owner_id')) k(rel,col)
$$;
do $$
begin
  if owner_calendar_private.keys_ready() is not true then
    raise exception 'Unicidade imediata de titular e imóvel obrigatória';
  end if;
end $$;

-- Uma inclusão nova toma KEY SHARE sobre a ficha e o cadastro. A proteção
-- contra a ausência aparente de partes depende das duas FKs reais, inclusive
-- seus gatilhos de inserção e alteração. Não usar em snapshots antigos.
create function owner_calendar_private.parties_ready()
returns boolean language sql stable set search_path = pg_catalog as $$
  select current_setting('session_replication_role')='origin'
    and current_setting('transaction_isolation')='read committed'
    and (select count(*)=3 and bool_and(c.relkind='r' and not c.relhassubclass
           and has_table_privilege(c.oid,'SELECT') and not row_security_active(c.oid))
         from pg_class c where c.relnamespace='public'::regnamespace
         and c.relname in ('implementation_owners','implementation_projects','owner_records'))
    and (select count(*)=4 and bool_and(a.attnotnull and a.atttypid=
            case a.attname when 'role' then 'text'::regtype else 'uuid'::regtype end)
         from pg_attribute a where a.attrelid=to_regclass('public.implementation_owners')
           and not a.attisdropped and a.attname in ('id','implementation_id','owner_id','role'))
    and bool_and(exists (
      select from pg_constraint k
      join pg_attribute s on s.attrelid=k.conrelid and s.attname=col and k.conkey=array[s.attnum]
      join pg_attribute d on d.attrelid=k.confrelid and d.attname='id' and k.confkey=array[d.attnum]
      where k.conrelid=to_regclass('public.implementation_owners') and k.contype='f'
        and k.confrelid=parent and k.convalidated and not k.condeferrable
        and (select count(distinct t.tgtype) from pg_trigger t where t.tgconstraint=k.oid
          and t.tgrelid=k.conrelid and t.tgisinternal and t.tgenabled in ('O','A')
          and t.tgtype in (5,17))=2
    ))
  from (values ('implementation_id','public.implementation_projects'::regclass),
    ('owner_id','public.owner_records'::regclass)) kref(col,parent)
$$;
do $$
begin
  if to_regclass('public.implementation_owners') is null then
    raise exception 'Tabela de participantes obrigatória';
  end if;
  lock table public.implementation_owners in share update exclusive mode;
  if owner_calendar_private.parties_ready() is not true then
    raise exception 'Catálogo dos participantes ou visibilidade incompatível';
  end if;
end $$;

create table owner_calendar_private.owner_access_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owner_records(id),
  core_owner_id_at_issue uuid not null,
  generation bigint not null check (generation > 0),
  token_hash text unique not null check (token_hash ~ '^[0-9a-f]{64}$'),
  scope_hash bytea not null,
  local_hash bytea not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  reason_code text,
  check (expires_at between created_at + interval '1 hour' and created_at + interval '2160 hours'),
  unique (core_owner_id_at_issue, generation)
);
create unique index owner_calendar_current_subject on owner_calendar_private.owner_access_links
  (core_owner_id_at_issue) where revoked_at is null;
create unique index owner_calendar_current_owner on owner_calendar_private.owner_access_links
  (owner_id) where revoked_at is null;

create table owner_calendar_private.owner_access_sessions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references owner_calendar_private.owner_access_links(id),
  session_hash text unique not null check (session_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null,
  last_user_activity_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '8 hours')
);
create index owner_calendar_link on owner_calendar_private.owner_access_sessions(link_id)
  where revoked_at is null;
create index owner_calendar_expiry on owner_calendar_private.owner_access_sessions(expires_at);

-- Janela deslizante. A chave é um digest gerado pelo servidor, nunca IP ou cookie.
create table owner_calendar_private.request_windows (
  kind text not null check (kind in ('exchange','read')),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  hits timestamptz[] not null,
  primary key (kind, key_hash)
);
alter table owner_calendar_private.request_windows enable row level security;
alter table owner_calendar_private.owner_access_links enable row level security;
alter table owner_calendar_private.owner_access_sessions enable row level security;
revoke all on all tables in schema owner_calendar_private from public, anon, authenticated, service_role;

-- Funções auxiliares invocadas pelo dono da RPC, sem privilégios próprios.
create function owner_calendar_private.close_link(
  link uuid, actor uuid, reason text, request uuid
) returns void language plpgsql set search_path = pg_catalog as $$
declare
  closed timestamptz := clock_timestamp();
  gen bigint;
begin
  update owner_calendar_private.owner_access_links set
    revoked_at = closed, revoked_by = actor, reason_code = reason
    where id = link and revoked_at is null returning generation into gen;
  if not found then return; end if;
  update owner_calendar_private.owner_access_sessions set revoked_at = closed
    where link_id = link and revoked_at is null;
  insert into public.audit_logs(actor_id,event,entity_type,entity_id,request_id,metadata)
  values (actor,'owner_calendar.closed','owner_access_link',link,request::text,
    jsonb_build_object('reason',reason,'generation',gen));
end $$;

-- Alterar e restaurar a identidade entre consultas não ressuscita uma geração.
-- Não corrige cadastros nem afeta links de outros fluxos.
create function owner_calendar_private.identity_change()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform owner_calendar_private.close_link(id,null,'identity_changed',gen_random_uuid())
    from owner_calendar_private.owner_access_links
    where owner_id = new.id and revoked_at is null;
  return new;
end $$;
create trigger owner_calendar_identity_change
  after update of core_owner_id, lifecycle_status on public.owner_records
  for each row when (old.core_owner_id is distinct from new.core_owner_id
    or old.lifecycle_status is distinct from new.lifecycle_status)
  execute function owner_calendar_private.identity_change();

-- Não ampliar a carteira por participação. Uma pessoa que só consta como
-- parte de outra ficha operacional precisa de revisão. Prospects não contam.
-- O chamador já detém o cadastro FOR UPDATE. Ordem fixa de pais e depois
-- filhos. A instrução posterior aos locks enxerga commits concorrentes em
-- READ COMMITTED, inclusive a primeira parte inserida em uma ficha.
create function owner_calendar_private.local_portfolio(local_owner uuid, subject uuid)
returns table(properties uuid[], fingerprint bytea)
language plpgsql set search_path = pg_catalog as $$
declare
  locked uuid[];
begin
  lock table public.implementation_projects, public.implementation_owners in row share mode;
  if owner_calendar_private.parties_ready() is not true then return; end if;

  select array_agg(id order by id) into locked from (
    select p.id from public.implementation_projects p
    where p.owner_id=local_owner or p.core_owner_id=subject or exists (
      select from public.implementation_owners o
      where o.implementation_id=p.id and o.owner_id=local_owner)
    order by p.id for update of p
  ) owned;
  if locked is null then return; end if;

  perform o.id from public.implementation_owners o
    where o.implementation_id=any(locked) or o.owner_id=local_owner
    order by o.id for share of o;

  -- Avaliar a composição novamente, sem aceitar uma ficha que não foi
  -- travada. A ausência de parte é compatível com o cadastro legado e
  -- jamais substitui a validação posterior do vínculo ativo no Core.
  return query
  with candidates as (
    select p.id,p.code,p.status,p.operational_status,p.owner_id,p.core_owner_id,
      p.core_property_id,parts.n,parts.matches,parts.party_id
    from public.implementation_projects p
    cross join lateral (
      select count(*) n, bool_and((o.owner_id=local_owner and o.role='proprietario') is true) matches,
        bool_or(o.owner_id=local_owner) involves, min(o.id::text) party_id
      from public.implementation_owners o where o.implementation_id=p.id
    ) parts
    where (p.status='ativo' or p.operational_status='operacao')
      and (p.owner_id=local_owner or p.core_owner_id=subject or parts.involves)
  )
  select array_agg(core_property_id order by core_property_id),
    sha256(convert_to(string_agg(id::text || '/' || core_property_id::text || '/' ||
      coalesce(party_id,'-'), ',' order by core_property_id),'UTF8'))
  from candidates
  having count(*)>0 and bool_and((id=any(locked) and status='ativo' and operational_status='operacao'
    and owner_id=local_owner and core_owner_id=subject and (n=0 or (n=1 and matches))
    and code not in ('IMP-00007','IMP-00015','IMP-00023','IMP-00024')
    and id not in ('aa6bcfe3-daff-48a8-b5da-7968fcb68e50','e5c7fbb5-fc64-447a-b2af-01817517c57b')
    and core_property_id not in ('8a63f56b-9d47-4c25-809f-6bf54f0b1d9a',
      '828b38a7-9250-48f5-9633-6f11b4183015','179ea1e1-2512-497b-9d3e-05c4c4c15cd8')) is true);
end $$;

-- A chave única de imóvel e a igualdade dos dois conjuntos impedem uma
-- ficha ausente, repetida ou de terceiro no retorno do Core.
create function owner_calendar_private.checked_scope(
  actual uuid[], properties jsonb, revision text
) returns bytea language plpgsql set search_path = pg_catalog as $$
declare
  wanted uuid[];
begin
  if jsonb_typeof(properties) is distinct from 'array'
     or (revision ~ '^[a-f0-9]{64}$') is not true then return null; end if;
  select array_agg(distinct value::uuid order by value::uuid) into wanted
    from jsonb_array_elements_text(properties);
  if wanted is null or array_position(wanted,null) is not null
     or cardinality(wanted) <> jsonb_array_length(properties)
     or actual is distinct from wanted then return null; end if;
  return sha256(convert_to(revision || ':' || array_to_string(wanted,','),'UTF8'));
end $$;

create function owner_calendar_private.rate_allowed(kind_in text, key_in text)
returns boolean language plpgsql set search_path = pg_catalog as $$
declare
  recent timestamptz[];
  checked_at timestamptz;
begin
  if kind_in is null or kind_in not in ('exchange','read')
     or (key_in ~ '^[0-9a-f]{64}$') is not true then return false; end if;
  insert into owner_calendar_private.request_windows values (kind_in,key_in,'{}')
    on conflict do nothing;
  select hits into recent from owner_calendar_private.request_windows
    where kind = kind_in and key_hash = key_in for update;
  if not found then return false; end if;
  checked_at := clock_timestamp();
  select array(select t from unnest(recent) t where t > checked_at - interval '1 minute')
    into recent;
  if cardinality(recent) >= (case kind_in when 'exchange' then 5 else 60 end)
    then return false; end if;
  update owner_calendar_private.request_windows set hits = array_append(recent,checked_at)
    where kind = kind_in and key_hash = key_in;
  -- Descarta somente janelas ociosas deste recurso. Sem espera entre chaves.
  delete from owner_calendar_private.request_windows where ctid in (
    select ctid from owner_calendar_private.request_windows
    where hits[cardinality(hits)] <= checked_at - interval '1 minute'
    limit 16 for update skip locked
  );
  return true;
end $$;
revoke all on all functions in schema owner_calendar_private from public, anon, authenticated, service_role;

-- Somente o servidor confiável deriva actor_id da sessão administrativa,
-- hashes dos segredos, access_revision e property_ids da leitura completa e vigente do Core.
create function public.owner_calendar_access(p_action text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog set timezone = 'UTC' as $$
declare
  req uuid := gen_random_uuid();
  actor uuid;
  permitted boolean;
  local_owner uuid;
  subject uuid;
  live boolean;
  link owner_calendar_private.owner_access_links%rowtype;
  sess owner_calendar_private.owner_access_sessions%rowtype;
  by_token boolean;
  digest_scope bytea;
  local_ids uuid[];
  local_digest bytea;
  hours integer;
  checked_at timestamptz;
  deadline timestamptz;
  reason text;
  response jsonb := '{"ok":true}';
begin
  if p_action is null or p_action not in
    ('subject','issue','revoke','resolve','exchange','verify','logout','rate','suspend')
    or jsonb_typeof(p_args) is distinct from 'object' then
    return '{"ok":false,"code":"invalid"}';
  end if;
  <<decision>>
  begin
    req := coalesce((p_args->>'request_id')::uuid,req);
    if p_action = 'rate' then
      if owner_calendar_private.rate_allowed(p_args->>'kind',p_args->>'key_hash') then
        return response;
      end if;
      reason := 'limited';
      exit decision;
    end if;
    if p_action in ('subject','issue','revoke') then
      select id, active and role in ('super_admin','admin') into actor, permitted
        from public.admin_profiles where id = (p_args->>'actor_id')::uuid for share;
      if permitted is not true then reason := 'forbidden'; exit decision; end if;
      local_owner := (p_args->>'owner_id')::uuid;
    else
      by_token := p_action = 'exchange' or
        (p_action in ('resolve','suspend') and p_args->>'token_hash' is not null);
      if by_token then
        select l.id,l.owner_id into link.id,local_owner from owner_calendar_private.owner_access_links l
          where l.token_hash = p_args->>'token_hash';
      else
        select l.id,l.owner_id into link.id,local_owner from owner_calendar_private.owner_access_links l
          join owner_calendar_private.owner_access_sessions s on s.link_id = l.id
          where s.session_hash = p_args->>'session_hash';
      end if;
    end if;

    -- Serialização por cadastro, inclusive se ainda não houver link.
    -- Ordem de bloqueio: proprietário, geração, sessão, fichas.
    select core_owner_id, lifecycle_status = 'ativo' into subject, live
      from public.owner_records where id = local_owner for update;
    if p_action = 'revoke' then
      perform owner_calendar_private.close_link(id,actor,'revoked',req)
        from owner_calendar_private.owner_access_links where owner_id = local_owner and revoked_at is null;
      return response;
    end if;
    if p_action = 'logout' then
      update owner_calendar_private.owner_access_sessions set revoked_at = clock_timestamp()
        where session_hash = p_args->>'session_hash' and revoked_at is null;
      exit decision;
    end if;
    if local_owner is null then reason := 'invalid'; exit decision; end if;
    -- Uma degradação do catálogo fecha o acesso, mas nunca impede encerrar
    -- a sessão, revogar a geração ou suspendê-la por perda da carteira.
    if p_action <> 'suspend' and owner_calendar_private.keys_ready() is not true then
      reason := 'scope'; exit decision;
    end if;
    if p_action = 'issue' and subject is not null then
      perform pg_advisory_xact_lock(hashtextextended('owner-calendar:' || subject::text,0));
    end if;
    if live is not true or subject is null or
       (select count(*) from public.owner_records where core_owner_id = subject) <> 1 then
      reason := 'scope'; exit decision;
    end if;
    if p_action not in ('subject','issue') then
      select * into link from owner_calendar_private.owner_access_links l
        where l.id = link.id and l.owner_id = local_owner and l.revoked_at is null
          and l.core_owner_id_at_issue = subject for update;
      if not found or link.expires_at <= clock_timestamp() then
        reason := 'invalid'; exit decision;
      end if;
      deadline := link.expires_at;
      if not by_token then
        select * into sess from owner_calendar_private.owner_access_sessions s
          where s.link_id = link.id and s.session_hash = p_args->>'session_hash'
            and s.revoked_at is null for update;
        deadline := least(sess.expires_at,sess.last_user_activity_at + interval '30 minutes',deadline);
        if not found or deadline <= clock_timestamp() then reason := 'invalid'; exit decision; end if;
      end if;
    end if;
    -- Nenhuma ida ao Core, renovação da atividade ou emissão se as partes
    -- já divergem. Confirmar a mesma composição após cada leitura remota.
    if p_action <> 'suspend' then
      select properties,fingerprint into local_ids,local_digest
        from owner_calendar_private.local_portfolio(local_owner,subject);
      if local_digest is null or (p_action not in ('issue','subject')
         and local_digest is distinct from link.local_hash) then
        reason := 'scope'; exit decision;
      end if;
    end if;
    if p_action not in ('resolve','subject') then
      if subject is distinct from (p_args->>'core_owner_id')::uuid then
        reason := 'scope'; exit decision;
      end if;
      if p_action = 'suspend' then
        perform owner_calendar_private.close_link(link.id,null,'no_portfolio',req);
        return response;
      end if;
      digest_scope := owner_calendar_private.checked_scope(
        local_ids,p_args->'property_ids',p_args->>'access_revision');
      if digest_scope is null or (p_action <> 'issue' and digest_scope <> link.scope_hash) then
        reason := 'scope'; exit decision;
      end if;
    end if;

    checked_at := clock_timestamp();
    if deadline <= checked_at then reason := 'invalid'; exit decision; end if;
    if p_action = 'issue' then
      hours := coalesce((p_args->>'ttl_hours')::integer,720);
      if hours not between 1 and 2160 or ((p_args->>'token_hash') ~ '^[0-9a-f]{64}$') is not true
        then reason := 'invalid'; exit decision; end if;
      perform owner_calendar_private.close_link(id,actor,'rotated',req)
        from owner_calendar_private.owner_access_links
        where (owner_id = local_owner or core_owner_id_at_issue = subject) and revoked_at is null;
      deadline := checked_at + make_interval(hours => hours);
      insert into owner_calendar_private.owner_access_links
        (owner_id,core_owner_id_at_issue,generation,token_hash,scope_hash,local_hash,created_by,created_at,expires_at)
        select local_owner,subject,coalesce(max(generation),0)+1,p_args->>'token_hash',
               digest_scope,local_digest,actor,checked_at,deadline
          from owner_calendar_private.owner_access_links where core_owner_id_at_issue = subject
        returning * into link;
    elsif p_action = 'exchange' then
      if ((p_args->>'session_hash') ~ '^[0-9a-f]{64}$') is not true then
        reason := 'invalid'; exit decision;
      end if;
      update owner_calendar_private.owner_access_sessions set revoked_at = checked_at
        where session_hash = p_args->>'previous_hash' and revoked_at is null;
      insert into owner_calendar_private.owner_access_sessions
        (link_id,session_hash,issued_at,last_user_activity_at,expires_at)
        values (link.id,p_args->>'session_hash',checked_at,checked_at,
          least(deadline,checked_at + interval '8 hours'));
      deadline := least(deadline,checked_at + interval '30 minutes');
    elsif p_action = 'resolve' and not by_token and p_args->'activity' = 'true'::jsonb then
      update owner_calendar_private.owner_access_sessions set last_user_activity_at = checked_at
        where id = sess.id;
      deadline := least(sess.expires_at,checked_at + interval '30 minutes');
    end if;
    response := response || jsonb_strip_nulls(jsonb_build_object(
      'owner_id',local_owner,'core_owner_id',subject,'expires_at',deadline));
  exception when data_exception or unique_violation or check_violation then
    -- Falha fechada, inclusive em colisão. Subtransação desfaz a rotação.
    reason := 'invalid';
  end decision;

  if reason is not null then response := jsonb_build_object('ok',false,'code',reason); end if;
  insert into public.audit_logs(actor_id,event,entity_type,entity_id,request_id,metadata)
  values(actor,'owner_calendar.' || p_action,'owner_access_link',link.id,req::text,
    jsonb_strip_nulls(jsonb_build_object('result',coalesce(reason,'ok'),'generation',link.generation)));
  return response;
end $$;
revoke all on function public.owner_calendar_access(text,jsonb) from public, anon, authenticated;
grant execute on function public.owner_calendar_access(text,jsonb) to service_role;
commit;
