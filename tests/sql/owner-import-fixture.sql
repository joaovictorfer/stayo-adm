-- Apenas para o cluster descartável de owner-import.mjs. Sem dados ou credenciais reais.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TYPE admin_role AS ENUM ('super_admin','admin','commercial','operations','finance','viewer');
CREATE TABLE admin_profiles (
  id uuid PRIMARY KEY, active boolean NOT NULL, role admin_role NOT NULL
);
CREATE TABLE owner_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, email text, phone text, document text,
  lifecycle_status text NOT NULL DEFAULT 'prospect' CHECK (lifecycle_status IN ('prospect','ativo','inativo')),
  core_owner_id uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE implementation_projects (
  id uuid PRIMARY KEY, code text NOT NULL, status text NOT NULL DEFAULT 'prospect', owner_id uuid REFERENCES owner_records,
  core_owner_id uuid, core_property_id uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX implementation_projects_core_property_unique
  ON implementation_projects (core_property_id) WHERE core_property_id IS NOT NULL;
CREATE TABLE implementation_owners (
  implementation_id uuid NOT NULL REFERENCES implementation_projects,
  owner_id uuid NOT NULL REFERENCES owner_records, role text NOT NULL
);
CREATE TABLE owner_portal_accounts (owner_id uuid NOT NULL UNIQUE REFERENCES owner_records);
-- O contrato histórico 0004 não garante uma FK entre convite e implantação.
CREATE TABLE owner_portal_invitations (
  implementation_id uuid NOT NULL, owner_id uuid REFERENCES owner_records,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day', revoked_at timestamptz
);
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER implementation_projects_set_updated_at BEFORE UPDATE ON implementation_projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER owner_records_set_updated_at BEFORE UPDATE ON owner_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A falha só é injetada depois que o cadastro novo já existe na transação.
CREATE FUNCTION simulate_link_error() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT FROM public.owner_records WHERE id = NEW.owner_id AND core_owner_id = NEW.core_owner_id) THEN
    RAISE EXCEPTION 'falha simulada após INSERT' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER simulate_link_error AFTER UPDATE ON implementation_projects
  FOR EACH ROW WHEN (NEW.code = 'ROLLBACK') EXECUTE FUNCTION simulate_link_error();

CREATE FUNCTION veto_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RETURN NULL;
END $$;
CREATE TRIGGER veto_link BEFORE UPDATE ON implementation_projects
  FOR EACH ROW WHEN (NEW.code = 'VETO') EXECUTE FUNCTION veto_link();
