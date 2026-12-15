-- Somente Stayo Adm. Datas de entrada, despesas e competências gravadas são eixos distintos.
-- Uma transferência registrada ou uma referência ao arquivo não comprova pagamento.
WITH pilot(code) AS (
  VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')
), scope AS (
  SELECT v.code, count(i.id) AS matches,
         CASE WHEN count(i.id) = 1 THEN min(i.id::text)::uuid END AS id
  FROM pilot v LEFT JOIN public.implementation_projects i ON i.code = v.code
  GROUP BY v.code
), reservations AS (
  SELECT r.implementation_id AS id, to_char(r.checkin_date,'YYYY-MM') AS period,
         count(*) AS total, count(r.central_reservation_id) AS central,
         count(*) FILTER (WHERE r.payout_flow='platform_auto') AS automatic,
         count(*) FILTER (WHERE cardinality(r.manual_amounts)>0) AS manual,
         count(*) FILTER (WHERE cardinality(r.missing_amounts)>0) AS pending,
         count(*) FILTER (WHERE r.missing_amounts && ARRAY['receivable_unavailable','central_cancelled_or_blocked']::text[]) AS pending_central,
         count(*) FILTER (WHERE r.missing_amounts && ARRAY['owner_direct','payout_pending','payout_flow_pending']::text[]) AS pending_direct_or_flow,
         count(*) FILTER (WHERE r.missing_amounts && ARRAY['inconsistent','legacy_unreconciled']::text[]) AS pending_reconciliation,
         count(*) FILTER (WHERE r.central_reservation_id IS NOT NULL AND strpos(coalesce(r.notes,''),'[finance-contract:finance-v1.2.0-2026-12-08]')=0) AS no_v12_marker,
         count(*) FILTER (WHERE strpos(r.notes,'[statement-excluded]')>0) AS excluded,
         count(*) FILTER (WHERE strpos(r.notes,'[fee-netted]')>0 OR strpos(r.notes,'[admin-pct:')>0) AS special_fee,
         count(*) FILTER (WHERE r.payout_flow='platform_auto' AND r.owner_direct_cents>0 AND NOT coalesce(r.missing_amounts && ARRAY['owner_direct','payout_pending']::text[],false)) AS direct_shield,
         count(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM public.op_tasks ot
           WHERE ot.payout_reservation_id=r.id AND ot.implementation_id=r.implementation_id
             AND (ot.completed_at IS NOT NULL OR ot.status ~* 'conclu|cancel|feito|done')
         )) AS task_shield
  FROM public.payout_reservations r JOIN scope s ON s.id=r.implementation_id
  GROUP BY 1,2
), expenses AS (
  SELECT e.implementation_id AS id, to_char(e.occurred_on,'YYYY-MM') AS period,
         count(*) AS total, count(*) FILTER (WHERE e.charged_to_owner) AS owner_charge
  FROM public.property_expenses e JOIN scope s ON s.id=e.implementation_id GROUP BY 1,2
), transfers AS (
  SELECT t.implementation_id AS id, t.competence AS period, count(*) AS total,
         count(q.id) AS transfers_with_request,
         count(*) FILTER (WHERE q.id IS NOT NULL AND q.receipt_path IS NOT NULL) AS receipt_refs,
         count(*) FILTER (WHERE q.id IS NOT NULL AND (q.implementation_id<>t.implementation_id OR q.competence<>t.competence)) AS mismatched_refs,
         min(t.created_at) AS first_recorded
  FROM public.payout_transfers t JOIN scope s ON s.id=t.implementation_id
  LEFT JOIN public.payout_payment_requests q ON q.transfer_id=t.id
  GROUP BY 1,2
), requests AS (
  SELECT q.implementation_id AS id, q.competence AS period, count(*) AS total,
         count(*) FILTER (WHERE q.transfer_id IS NULL AND q.expires_at>=now()) AS unexpired,
         count(*) FILTER (WHERE q.transfer_id IS NULL AND q.expires_at<now()) AS expired,
         count(q.transfer_id) AS linked
  FROM public.payout_payment_requests q JOIN scope s ON s.id=q.implementation_id GROUP BY 1,2
), adjustments AS (
  SELECT a.implementation_id AS id, a.competence AS period, count(*) AS total,
         count(DISTINCT a.reservation_id) AS changed_rows,
         count(*) FILTER (WHERE a.created_at>t.first_recorded) AS after_transfer,
         count(*) FILTER (WHERE a.implementation_id<>r.implementation_id OR a.competence<>to_char(r.checkin_date,'YYYY-MM')) AS historical_mismatch
  FROM public.payout_reservation_adjustments a JOIN scope s ON s.id=a.implementation_id
  LEFT JOIN transfers t ON t.id=a.implementation_id AND t.period=a.competence
  LEFT JOIN public.payout_reservations r ON r.id=a.reservation_id
  GROUP BY 1,2
), periods AS (
  SELECT id,period FROM reservations UNION SELECT id,period FROM expenses
  UNION SELECT id,period FROM transfers UNION SELECT id,period FROM requests
  UNION SELECT id,period FROM adjustments
)
SELECT s.code,s.matches,
       CASE WHEN k.period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN k.period
            WHEN k.period IS NOT NULL THEN 'INVALID' END AS competence,
       r.total AS reservations,r.central,r.automatic,r.manual,r.pending,r.pending_central,
       r.pending_direct_or_flow,r.pending_reconciliation,r.no_v12_marker,r.excluded,r.special_fee,
       r.direct_shield,r.task_shield,e.total AS expenses,e.owner_charge,
       t.total AS transfers,t.transfers_with_request,t.receipt_refs,t.mismatched_refs,
       q.total AS requests,q.unexpired,q.expired,q.linked,
       a.total AS adjustment_events,a.changed_rows,a.after_transfer,a.historical_mismatch
FROM scope s LEFT JOIN periods k ON k.id=s.id
LEFT JOIN reservations r ON r.id=k.id AND r.period=k.period
LEFT JOIN expenses e ON e.id=k.id AND e.period=k.period
LEFT JOIN transfers t ON t.id=k.id AND t.period=k.period
LEFT JOIN requests q ON q.id=k.id AND q.period=k.period
LEFT JOIN adjustments a ON a.id=k.id AND a.period=k.period
ORDER BY s.code,k.period;

WITH pilot(code) AS (
  VALUES ('IMP-00024'), ('IMP-00023'), ('IMP-00015')
), scope AS (
  SELECT v.code, count(i.id) AS matches,
         CASE WHEN count(i.id)=1 THEN min(i.id::text)::uuid END AS id
  FROM pilot v LEFT JOIN public.implementation_projects i ON i.code=v.code
  GROUP BY v.code
)
SELECT s.code,s.matches,
       i.status='ativo' AND i.core_property_id IS NOT NULL AS payout_selection,
       i.operational_status='operacao' AND i.core_property_id IS NOT NULL AS recurring_sync_selection,
       i.owner_id IS NOT NULL AS local_owner,i.core_owner_id IS NOT NULL AS external_owner,
       (SELECT count(*) FROM public.implementation_contract_conditions c WHERE c.implementation_id=s.id AND c.administration_fee BETWEEN 0 AND 100) AS fee_records_in_range,
       (SELECT count(*) FROM public.owner_payout_accounts a WHERE a.implementation_id=s.id) AS account_records,
       count(l.id) AS legacy_publications,
       count(l.id) FILTER (WHERE l.revoked_at IS NULL AND l.expires_at>now()) AS in_window,
       count(l.id) FILTER (WHERE l.revoked_at IS NULL AND l.expires_at>now() AND l.owner_id=i.owner_id) AS in_window_current_owner,
       count(l.id) FILTER (WHERE l.owner_id IS DISTINCT FROM i.owner_id) AS other_historical_owner
FROM scope s LEFT JOIN public.implementation_projects i ON i.id=s.id
LEFT JOIN public.owner_workspace_links l ON l.implementation_id=s.id
GROUP BY s.code,s.matches,s.id,i.id ORDER BY s.code;

-- Condições ATUAIS. Não extrapolar aos fechamentos anteriores nem deduzir beneficiário.
SELECT i.code,c.payout_mode,c.administration_fee IS NOT NULL AS has_fee,
       c.administration_fee BETWEEN 0 AND 100 AS fee_in_range,c.updated_at AS condition_version,
       nullif(btrim(c.payout_rule),'') IS NOT NULL AS has_rule
FROM public.implementation_projects i
LEFT JOIN public.implementation_contract_conditions c ON c.implementation_id=i.id
WHERE i.code IN ('IMP-00024','IMP-00023','IMP-00015') ORDER BY i.code;

-- Comparar solicitações e baixas inclusive se a outra ponta estiver fora do piloto.
-- Não projetar snapshot, conta, chave, comprovante, valor, nome ou caminho.
WITH pairs AS (
 SELECT i.code AS request_project,j.code AS transfer_project,
        coalesce(q.competence,t.competence) AS period,q.id AS request_id,t.id AS transfer_id,
        q.transfer_id IS NOT NULL AND t.id IS NULL AS hidden_transfer,
        q.receipt_path IS NOT NULL AS receipt_ref,
        q.fingerprint=md5(q.snapshot::text) AS intact,
        t.amount_cents<q.amount_cents AS partial,t.amount_cents>q.amount_cents AS above,
        q.competence<>t.competence OR q.implementation_id<>t.implementation_id AS different_target,
        t.paid_on IS NOT NULL AS marked_paid
 FROM public.payout_payment_requests q FULL JOIN public.payout_transfers t ON t.id=q.transfer_id
 LEFT JOIN public.implementation_projects i ON i.id=q.implementation_id
 LEFT JOIN public.implementation_projects j ON j.id=t.implementation_id
 WHERE i.code IN ('IMP-00024','IMP-00023','IMP-00015') OR j.code IN ('IMP-00024','IMP-00023','IMP-00015')
)
SELECT request_project,transfer_project,
       CASE WHEN period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN period ELSE 'INVALID' END AS competence,
       count(request_id) AS requests,count(transfer_id) AS transfers,count(*) FILTER (WHERE marked_paid) AS paid_field,
       count(*) FILTER (WHERE request_id IS NULL) AS no_visible_request,
       count(*) FILTER (WHERE hidden_transfer) AS missing_transfer,
       count(*) FILTER (WHERE request_id IS NOT NULL AND intact IS NOT TRUE) AS check_snapshot,
       count(*) FILTER (WHERE partial) AS partial_records,count(*) FILTER (WHERE above) AS above_request,
       count(*) FILTER (WHERE different_target) AS mismatched,
       count(*) FILTER (WHERE receipt_ref) AS receipt_references
FROM pairs GROUP BY 1,2,3 ORDER BY 1,2,3;

-- Opcional. Somente se houver leitura integral e autorizada de storage.objects.
-- Conferir a referência sem abrir, assinar URL, baixar, remover ou gerar arquivo.
SELECT i.code,CASE WHEN q.competence ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN q.competence ELSE 'INVALID' END AS period,
       count(q.receipt_path) AS receipt_refs,count(o.id) AS objects_found,
       count(*) FILTER (WHERE q.receipt_path IS NOT NULL AND o.id IS NULL) AS absent_or_hidden
FROM public.payout_payment_requests q JOIN public.implementation_projects i ON i.id=q.implementation_id
LEFT JOIN storage.objects o ON o.bucket_id='payout-receipts' AND o.name=q.receipt_path
WHERE i.code IN ('IMP-00024','IMP-00023','IMP-00015') GROUP BY 1,2 ORDER BY 1,2;
