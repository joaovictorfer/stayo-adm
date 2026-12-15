-- Banco descartável de tests/sql/c1.mjs. Apenas os identificadores do perímetro
-- C1 são fixos. Todas as pessoas, relações, reservas e ações são sintéticas.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('email','c1@example.invalid')
$$;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, metadata jsonb,
  UNIQUE (bucket_id, name)
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT ALL ON storage.objects TO service_role,authenticated;
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT string_to_array($1,'/')
$$;

-- @dependencies
-- Recorte das dependências indiretas de onboarding, inventário e condições comerciais.
CREATE TABLE public.implementation_owners (
  implementation_id uuid REFERENCES implementation_projects ON DELETE CASCADE,
  owner_id uuid REFERENCES owner_records ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'proprietario', PRIMARY KEY(implementation_id,owner_id)
);
CREATE TABLE public.implementation_contract_conditions (
  implementation_id uuid PRIMARY KEY REFERENCES implementation_projects,
  administration_fee numeric, payout_rule text
);
CREATE TABLE public.implementation_property_details (implementation_id uuid PRIMARY KEY);
ALTER TABLE implementation_property_details ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.implementation_timeline_steps (
 id uuid PRIMARY KEY, implementation_id uuid, done_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.implementation_supply_items (id uuid PRIMARY KEY);
CREATE TABLE public.owner_payout_accounts (
  implementation_id uuid PRIMARY KEY, account_holder text, pix_type text, pix_key text
);
CREATE TABLE public.owner_onboarding_profiles (
  implementation_id uuid PRIMARY KEY, city text, submitted_at timestamptz,
  email text, phone text, tax_id text, legal_name text
);
CREATE TABLE public.owner_intake_links (
  id uuid PRIMARY KEY, implementation_id uuid, expires_at timestamptz, revoked_at timestamptz
);
CREATE TABLE public.implementation_field_links (LIKE owner_intake_links INCLUDING ALL);
CREATE TABLE public.implementation_survey_links (LIKE owner_intake_links INCLUDING ALL);
ALTER TABLE proposal_share_links ADD COLUMN expires_at timestamptz, ADD COLUMN revoked_at timestamptz;
CREATE TABLE public.portal_visibility_releases (implementation_id uuid, revoked_at timestamptz);
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT SELECT ON implementation_projects,owner_records,owner_portal_accounts TO anon;

-- @rows
CREATE FUNCTION fixture_id(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE label
    WHEN 'a' THEN 'aa6bcfe3-daff-48a8-b5da-7968fcb68e50'
    WHEN 'd' THEN 'e5c7fbb5-fc64-447a-b2af-01817517c57b'
    WHEN 'core-a' THEN '8a63f56b-9d47-4c25-809f-6bf54f0b1d9a'
    WHEN 'core-d' THEN '828b38a7-9250-48f5-9633-6f11b4183015'
    WHEN 'a106' THEN 'ed4f4ec5-7771-48e0-b69a-8801983b6f6a'
    ELSE overlay(overlay(md5('synthetic-c1-'||label) placing '4' from 13) placing '8' from 17)
  END::uuid
$$;
INSERT INTO auth.users SELECT fixture_id(r::text) FROM unnest(enum_range(NULL::admin_role)) r;
INSERT INTO admin_profiles(id,full_name,role)
SELECT fixture_id(r::text), 'Teste '||r::text,r FROM unnest(enum_range(NULL::admin_role)) r;
INSERT INTO auth.users VALUES (fixture_id('inactive')),(fixture_id('no_profile')),(fixture_id('owner'));
INSERT INTO admin_profiles(id,full_name,role,active) VALUES (fixture_id('inactive'),'Teste','admin',false);

INSERT INTO owner_records(id,name) VALUES (fixture_id('person'),'Titular sintético');
INSERT INTO implementation_projects(id,code,status,operational_status,owner_id,core_property_id) VALUES
  (fixture_id('a'),'IMP-00023','ativo','operacao',fixture_id('person'),fixture_id('core-d')),
  (fixture_id('d'),'IMP-00015','ativo','operacao',fixture_id('person'),fixture_id('core-a')),
  (fixture_id('a106'),'IMP-00024','em_implantacao','implantacao',NULL,NULL),
  (fixture_id('prospect'),'IMP-00007','prospect','nao_classificado',NULL,fixture_id('unresolved-core'));
INSERT INTO implementation_projects(id,code,status,operational_status,core_property_id)
SELECT fixture_id('ok'||n),'TEST-'||n,
       'ativo','operacao',fixture_id('other-core'||n)
FROM generate_series(1,19) n;

-- Uma conta com acesso legítimo também a uma terceira ficha não protegida.
INSERT INTO owner_records(id,name) VALUES (fixture_id('second'),'Outro titular sintético');
UPDATE implementation_projects SET owner_id=fixture_id('second') WHERE id=fixture_id('ok1');
INSERT INTO implementation_owners VALUES (fixture_id('ok1'),fixture_id('person'));
INSERT INTO owner_payout_accounts(implementation_id,pix_type,pix_key)
SELECT id,'email','c1@example.invalid' FROM implementation_projects WHERE owner_id IS NOT NULL;
INSERT INTO implementation_contract_conditions(implementation_id,administration_fee)
SELECT id,20 FROM implementation_projects;
INSERT INTO op_staff(id,name) VALUES (fixture_id('staff'),'Equipe sintética');

-- O trigger real gera cinco limpezas futuras, duas em dezembro e três em janeiro.
WITH stays AS (
  SELECT n,CASE WHEN n<=2 THEN make_date(extract(year FROM current_date)::int-1,11,16+n)
                WHEN n<=4 THEN make_date(extract(year FROM current_date)::int+1,12,n)
                WHEN n=6 THEN make_date(extract(year FROM current_date)::int+2,1,1)
                ELSE make_date(extract(year FROM current_date)::int+2,1,n) END AS departure
  FROM generate_series(1,7) n
)
INSERT INTO payout_reservations(id,central_reservation_id,implementation_id,channel,guest_name,
                                checkin_date,checkout_date,gross_cents)
SELECT fixture_id('res'||n),fixture_id('central'||n),
       fixture_id(CASE WHEN n IN (1,3,5,7) THEN 'a' ELSE 'd' END),
       'direta','Teste',departure-1,departure,50000 FROM stays;
INSERT INTO property_expenses(implementation_id,occurred_on,description,amount_cents,charged_to_owner)
SELECT fixture_id(label),make_date(extract(year FROM current_date)::int+1,11,1),'Teste',100,true
FROM (VALUES ('a'),('d')) x(label);

-- Variações adversas sintéticas para revalidar acessos, solicitações e comprovantes anteriores.
INSERT INTO owner_portal_accounts(id,owner_id) VALUES (fixture_id('owner'),fixture_id('person'));
INSERT INTO owner_tasks(id,owner_id,implementation_id,kind,title)
VALUES (fixture_id('owner-task'),fixture_id('person'),fixture_id('a'),'test','Teste');
INSERT INTO implementation_inspections(id,implementation_id) VALUES (fixture_id('inspection'),fixture_id('a'));
INSERT INTO property_history_cases(id,implementation_id,category,phase,title)
VALUES (fixture_id('case'),fixture_id('a'),'reserva','operacao','Teste');
INSERT INTO attachments(owner_id,implementation_id,storage_path,category,mime_type,size_bytes,filename,uploaded_by)
VALUES (fixture_id('person'),fixture_id('a'),fixture_id('person')::text||'/unit/test','test','application/pdf',10,
 'test.pdf',fixture_id('owner'));
INSERT INTO storage.objects(bucket_id,name) SELECT 'owner-attachments', storage_path FROM attachments;
INSERT INTO implementation_timeline_updates(id,implementation_id,title,owner_visible)
VALUES (fixture_id('history-a'),fixture_id('a'),'Exemplo',true);
INSERT INTO owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by)
SELECT id,owner_id,repeat('a',64),jsonb_build_object('implementationId',id,'history','[]'::jsonb,'months',jsonb_build_array(
  jsonb_build_object('reservations',jsonb_build_array(jsonb_build_object('id',fixture_id('res3')))))),
  fixture_id('admin') FROM implementation_projects WHERE id=fixture_id('a');
INSERT INTO owner_workspace_links(implementation_id,owner_id,token_hash,snapshot,created_by)
VALUES (fixture_id('ok1'),fixture_id('second'),repeat('b',64),jsonb_build_object('implementationId',fixture_id('ok1'),'history','[]'::jsonb,'months','[]'::jsonb),fixture_id('admin'));
INSERT INTO initial_charges(code,implementation_id,owner_id,proposal_id)
VALUES ('test',fixture_id('a'),fixture_id('person'),fixture_id('offer'));
INSERT INTO stayo_charges(id,draft,implementation_id,snapshot,state,token_hash,expires_at,created_by)
VALUES (fixture_id('charge'),'{}',fixture_id('d'),'{}','open',repeat('c',64),now()+interval '1 day',fixture_id('admin'));
SELECT set_config('request.jwt.claim.sub',fixture_id('finance')::text,false);
SELECT admin_prepare_payout(implementation_id,to_char(checkin_date,'YYYY-MM'))
FROM payout_reservations WHERE id=fixture_id('res3');
SELECT set_config('request.jwt.claim.sub','',false);
INSERT INTO storage.objects(bucket_id,name,metadata)
SELECT 'payout-receipts',implementation_id::text||'/'||id::text||'/receipt',
       '{"size":100,"mimetype":"application/pdf"}' FROM payout_payment_requests;
