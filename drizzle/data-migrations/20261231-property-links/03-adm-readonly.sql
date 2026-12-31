-- Stayo Adm. Conferência somente leitura do lote. Rodar antes e depois.
-- O total da coluna divergencias deve ser zero após a aplicação.
with targets(reservation_code,destination) as (
  values ('RSV-00494','IMP-00015'), ('RSV-00546','IMP-00015'),
    ('RSV-00537','IMP-00015'), ('RSV-00555','IMP-00015'),
    ('RSV-00498','IMP-00023'), ('RSV-00575','IMP-00023'),
    ('RSV-00545','IMP-00024'), ('RSV-00551','IMP-00024')
), wanted(code,property_id) as (
  values ('IMP-00015','828b38a7-9250-48f5-9633-6f11b4183015'::uuid),
    ('IMP-00023','8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid),
    ('IMP-00024','179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid)
)
select w.code, p.core_property_id=w.property_id as vinculo_correto,
  count(r.id) as reservas, count(t.id) as rotinas,
  count(*) filter (where r.implementation_id is distinct from p.id or r.id is null
    or (t.id is not null and (t.implementation_id is distinct from p.id or t.status<>'pendente'
        or t.due_date is distinct from r.checkout_date))
    or ((m.reservation_code in ('RSV-00494','RSV-00498')) is distinct from (t.id is null))) as divergencias,
  (select count(*) from public.audit_logs l where l.entity_id=p.id and l.event='core.property_reconciled'
    and l.request_id='20261231-imp15-23-24-v1') as auditorias
from wanted w join targets m on m.destination=w.code
  left join public.implementation_projects p on p.code=w.code
  left join public.payout_reservations r on r.reservation_code=m.reservation_code
  left join public.op_tasks t on t.payout_reservation_id=r.id
group by w.code,w.property_id,p.id,p.core_property_id order by w.code;
