-- Só estende a espera pela resposta da carga mensal. Não roda a rotina, não
-- muda URL, credenciais ou frequência e não cria um job onde não havia um.
do $$
declare
  prior text;
  target bigint;
  revised text;
begin
  if to_regclass('cron.job') is null then return; end if;
  select jobid,command into target,prior from cron.job
    where jobname='sync-upcoming-reservations';
  if not found then return; end if;
  if prior is null or position('/api/public/jobs/sync-reservations' in prior)=0
      or regexp_count(prior,'net[.]http_post[[:space:]]*[(]',1,'i')<>1
      or regexp_count(prior,'net[.]http_post[[:space:]]*[(][[:space:]]*url[[:space:]]*:=',1,'i')<>1
      or prior ~* 'timeout_milliseconds' or to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') is null
      then raise exception 'Rotina de sincronização divergente. Confira o agendamento antes de continuar.';
  end if;
  revised:=regexp_replace(prior,'(net[.]http_post[[:space:]]*[(])',E'\\1timeout_milliseconds := 180000, ','i');
  if revised=prior or replace(revised,'timeout_milliseconds := 180000, ','')<>prior then
    raise exception 'Não foi possível isolar a configuração de tempo da rotina.';
  end if;
  begin
    perform cron.alter_job(target, command=>revised);
    if not exists (select 1 from cron.job where jobid=target and command=revised)
      then raise exception 'Agendamento divergente.'; end if;
  exception when others then
    raise exception 'Ajuste de tempo do agendamento não confirmado.';
  end;
end $$;
