-- Stayo App. Apenas leitura. Rodar imediatamente antes de conferir o lote no ADM.
-- A assinatura cobre a identificação oficial, o destino, as datas e o canal de cada reserva.
select (select count(*) from public.reservations where reservation_code in ('RSV-00494', 'RSV-00498', 'RSV-00537', 'RSV-00545', 'RSV-00546', 'RSV-00551', 'RSV-00555', 'RSV-00575')) as raw_rows,
  count(*) as bookings, count(distinct r.id) as references_found,
  count(distinct r.reservation_code) as unique_codes,
  count(*) filter (where p.code = 'VE-D306') as d306,
  count(*) filter (where p.code = 'RV-A206') as a206,
  count(*) filter (where p.code = 'RV-A106') as a106,
  encode(sha256(convert_to(string_agg(concat_ws('|',r.reservation_code, r.id, p.id,
    to_char(r.checkin_date,'YYYY-MM-DD'), to_char(r.checkout_date,'YYYY-MM-DD'), lower(r.channel)),
    E'\n' order by r.reservation_code), 'UTF8')), 'hex') as fingerprint
from public.reservations r join public.properties p on p.id = r.property_id
where r.reservation_code in ('RSV-00494', 'RSV-00498', 'RSV-00537', 'RSV-00545', 'RSV-00546', 'RSV-00551', 'RSV-00555', 'RSV-00575')
  and (p.id,p.code,p.property_code) in (
    ('828b38a7-9250-48f5-9633-6f11b4183015'::uuid,'VE-D306','IMV-00023'),
    ('8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'::uuid,'RV-A206','IMV-00028'),
    ('179ea1e1-2512-497b-9d3e-05c4c4c15cd8'::uuid,'RV-A106','IMV-00030'))
  and p.status = 'active' and r.reservation_status = 'confirmed'
  and not r.is_block and not r.finance_excluded and not r.sync_needs_review
  and r.merged_into_reservation_id is null and lower(r.channel) = 'airbnb';
