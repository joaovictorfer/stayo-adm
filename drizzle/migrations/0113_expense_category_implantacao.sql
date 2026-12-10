DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint WHERE conrelid = 'public.property_expenses'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%category%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.property_expenses DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE public.property_expenses ADD CONSTRAINT property_expenses_category_check CHECK (category = ANY (ARRAY['manutencao','lavanderia','compras','limpeza','taxas','implantacao','outro']));