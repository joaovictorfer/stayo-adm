-- PROPOSTA. NÃO APLICAR. Exclusiva do Stayo Adm após autorização específica.
-- Mesmo nome e definição da chave prevista em owner-import-v1.sql da #50.
-- Pré-requisito da #54 independente da importação. Não instala nem concede RPCs.
-- Se a chave já estiver presente, conferir a pós-condição e NÃO repetir o DDL.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '8s';
LOCK TABLE public.owner_records IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
  IF pg_is_in_recovery() OR current_user IN ('anon','authenticated','service_role')
    OR row_security_active('public.owner_records'::regclass)
    OR NOT EXISTS (
      SELECT FROM pg_attribute a JOIN pg_class c ON a.attrelid=c.oid
      WHERE c.oid='public.owner_records'::regclass AND c.relkind='r' AND NOT c.relhassubclass
        AND a.attname='core_owner_id' AND a.atttypid='uuid'::regtype AND NOT a.attisdropped
        AND NOT a.attnotnull
    ) THEN RAISE EXCEPTION 'Catálogo ou visibilidade incompatível'; END IF;
  IF to_regclass('public.owner_records_core_owner_v1_unique') IS NOT NULL OR EXISTS (
    SELECT FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0]
    WHERE a.attrelid='public.owner_records'::regclass AND a.attname='core_owner_id'
      AND i.indisunique AND i.indnkeyatts=1
  ) THEN RAISE EXCEPTION 'Chave ou objeto anterior requer revisão'; END IF;
  IF EXISTS (SELECT FROM public.owner_records WHERE core_owner_id IS NOT NULL
             GROUP BY core_owner_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Identidade oficial repetida. Nenhum vínculo foi alterado';
  END IF;
END $guard$;
CREATE UNIQUE INDEX owner_records_core_owner_v1_unique
  ON public.owner_records (core_owner_id) WHERE core_owner_id IS NOT NULL;
COMMIT;
