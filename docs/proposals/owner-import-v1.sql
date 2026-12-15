-- Contrato permanente da Etapa 1A, revisado na C1.1 | PROPOSTA. Fora das trilhas de aplicação automática.
-- Exige preflight, revisão do catálogo e autorização separada. Sem saneamento implícito.
BEGIN;
SET LOCAL lock_timeout = '2s';

-- Nulos continuam válidos para prospects. A mesma pessoa pode ter várias fichas.
-- Duplicata legada ou objeto homônimo aborta a transação inteira.
CREATE UNIQUE INDEX owner_records_core_owner_v1_unique
  ON public.owner_records (core_owner_id) WHERE core_owner_id IS NOT NULL;

-- Uma chamada por ficha. Só o servidor pode fornecer o ator e o titular validado no APP.
CREATE FUNCTION public.import_owner_v1(
  p_actor uuid, p_project uuid, p_property uuid, p_updated_at timestamptz,
  p_expected_owner uuid, p_expected_core uuid, p_local uuid, p_core uuid,
  p_name text, p_phone text, p_email text, p_preview boolean
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '2s'
AS $$
DECLARE
  v_project record;
  v_id uuid;
  v_status text;
  v_created boolean := false;
  v_written record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Releitura do vínculo exige READ COMMITTED' USING ERRCODE='40001';
  END IF;
  IF p_preview IS NULL OR p_core IS NULL OR p_property IS NULL OR p_updated_at IS NULL THEN
    RAISE EXCEPTION 'Parâmetros incompletos' USING ERRCODE = '22023';
  END IF;

  -- O JWT do usuário passa por has_admin_role no servidor. Aqui o executor é service_role.
  -- Manter o perfil estável durante a confirmação, sem tomar locks de escrita na prévia.
  IF NOT p_preview THEN
    PERFORM 1 FROM public.admin_profiles WHERE id = p_actor FOR SHARE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_profiles
    WHERE id = p_actor AND active AND role IN ('super_admin', 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso restrito' USING ERRCODE = '42501';
  END IF;

  IF NOT p_preview THEN
    -- Uma ficha por transação curta. Impedir novas referências (inclusive numa
    -- ficha diferente) entre a verificação de compartilhamento e o vínculo.
    LOCK TABLE public.implementation_projects IN SHARE ROW EXCLUSIVE MODE;
    LOCK TABLE public.implementation_owners, public.owner_portal_accounts,
               public.owner_portal_invitations, public.owner_workspace_links,
               public.portal_visibility_releases, public.owner_intake_links IN SHARE MODE;
    PERFORM 1 FROM public.implementation_projects WHERE id = p_project FOR UPDATE;
  END IF;
  SELECT owner_id, core_owner_id, core_property_id, updated_at, status, operational_status INTO v_project
    FROM public.implementation_projects WHERE id = p_project;
  IF NOT FOUND OR v_project.core_property_id IS DISTINCT FROM p_property
     OR (v_project.core_owner_id IS NOT NULL AND v_project.core_owner_id <> p_core)
     OR EXISTS (SELECT 1 FROM public.implementation_projects
                WHERE core_property_id = p_property AND id <> p_project) THEN
    RETURN 'review';
  END IF;

  IF p_preview THEN
    SELECT id, lifecycle_status INTO v_id, v_status
      FROM public.owner_records WHERE core_owner_id = p_core;
  ELSE
    SELECT id, lifecycle_status INTO v_id, v_status
      FROM public.owner_records WHERE core_owner_id = p_core FOR UPDATE;
  END IF;
  IF p_local IS DISTINCT FROM v_id
     OR (v_id IS NOT NULL AND (v_status IS NULL OR v_status NOT IN ('prospect','ativo')))
     OR (v_project.owner_id IS NOT NULL AND v_project.owner_id IS DISTINCT FROM v_id)
     OR (SELECT count(*) > 1 OR coalesce(bool_or(
            owner_id IS DISTINCT FROM v_id OR role IS DISTINCT FROM 'proprietario'), false)
         FROM public.implementation_owners WHERE implementation_id = p_project) THEN
    RETURN 'review';
  END IF;
  -- Conferir a versão inclusive em reenvio. Uma prévia obsoleta não autoriza
  -- qualquer mudança, nem quando o novo estado parece igual ao solicitado.
  IF v_project.updated_at IS DISTINCT FROM p_updated_at
     OR v_project.owner_id IS DISTINCT FROM p_expected_owner
     OR v_project.core_owner_id IS DISTINCT FROM p_expected_core
     OR (v_id IS NULL AND nullif(btrim(p_name), '') IS NULL)
     OR EXISTS (SELECT FROM public.implementation_projects q WHERE q.id<>p_project
                AND (q.owner_id=v_id OR q.core_owner_id=p_core))
     OR EXISTS (SELECT FROM public.implementation_owners q WHERE q.implementation_id<>p_project
                AND q.owner_id=v_id)
     OR EXISTS (SELECT FROM public.owner_portal_accounts WHERE owner_id=v_id)
     OR EXISTS (SELECT FROM public.owner_portal_invitations
                WHERE (implementation_id=p_project OR owner_id=v_id) AND revoked_at IS NULL
                  AND (expires_at IS NULL OR expires_at>=now()))
     OR EXISTS (SELECT FROM public.owner_workspace_links WHERE implementation_id=p_project OR owner_id=v_id)
     OR EXISTS (SELECT FROM public.portal_visibility_releases WHERE implementation_id=p_project AND revoked_at IS NULL)
     OR EXISTS (SELECT FROM public.owner_intake_links WHERE implementation_id=p_project AND revoked_at IS NULL
                 AND (expires_at IS NULL OR expires_at>=now())) THEN
    RETURN 'review';
  END IF;
  IF v_project.owner_id IS NOT NULL AND v_project.core_owner_id = p_core THEN
    RETURN 'unchanged';
  END IF;
  IF v_project.status='ativo' OR v_project.operational_status='operacao' THEN
    RETURN 'review';
  END IF;
  IF p_preview THEN
    RETURN CASE WHEN v_id IS NULL THEN 'created' ELSE 'linked' END;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.owner_records (core_owner_id, name, phone, email, lifecycle_status)
      VALUES (p_core, btrim(p_name), p_phone, p_email, 'prospect')
      ON CONFLICT (core_owner_id) WHERE core_owner_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_id;
    v_created := FOUND;
    IF NOT v_created THEN
      -- Um cadastro surgiu após a confirmação. A decisão anterior perdeu validade.
      RETURN 'review';
    END IF;
  END IF;

  UPDATE public.implementation_projects
    SET owner_id = v_id, core_owner_id = p_core
    WHERE id = p_project AND core_property_id = p_property AND updated_at = p_updated_at
      AND owner_id IS NOT DISTINCT FROM p_expected_owner
      AND core_owner_id IS NOT DISTINCT FROM p_expected_core
    RETURNING owner_id, core_owner_id INTO v_written;
  IF NOT FOUND OR v_written.owner_id IS DISTINCT FROM v_id
     OR v_written.core_owner_id IS DISTINCT FROM p_core THEN
    -- Uma exceção reverte também a criação do cadastro, inclusive se um trigger vetar o UPDATE.
    RAISE EXCEPTION 'Vínculo não confirmado' USING ERRCODE = '40001';
  END IF;
  RETURN CASE WHEN v_created THEN 'created' ELSE 'linked' END;
END;
$$;

REVOKE ALL ON FUNCTION public.import_owner_v1(uuid,uuid,uuid,timestamptz,uuid,uuid,uuid,uuid,text,text,text,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_owner_v1(uuid,uuid,uuid,timestamptz,uuid,uuid,uuid,uuid,text,text,text,boolean)
  TO service_role;
COMMIT;
