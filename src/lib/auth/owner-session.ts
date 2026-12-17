/**
 * Autenticação real do PROPRIETÁRIO (Fase 17H) — diferente de
 * `src/lib/auth/session.ts` (time interno): aqui a conta nasce depois do
 * auto-cadastro (Fase 8/16), no mesmo portal público, com o mesmo token
 * do convite provando que quem está criando a senha é quem recebeu o
 * link. Nunca existe login de proprietário sem essa prova — não dá para
 * criar conta "solta" sem token.
 *
 * Vínculo de verdade sempre pela RPC `owner_account_link` (migration
 * 0013, `security definer`) — nunca um `insert` direto em
 * `owner_portal_accounts` pelo cliente (a tabela não tem policy de
 * insert para ninguém além dessa função).
 */

import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

import { getSupabaseBrowserClient, isSupabaseConfigured } from "../api/supabase-client";
import { eligibleOwnerAccount, ownerSessionId } from "../owner-portal-eligibility";
import type { OwnerPortalRole } from "../owner-permissions";

export interface OwnerPortalAccount {
  id: string;
  ownerId: string;
  role: OwnerPortalRole;
  sharePercent: number | null;
  createdAt: string;
}

export type OwnerAccountSetupResult =
  | { status: "linked"; session: Session; account: OwnerPortalAccount }
  | { status: "confirmation_required"; session: null; account: null };

interface OwnerPortalAccountRow {
  id: string;
  owner_id: string;
  role?: OwnerPortalRole | null;
  share_percent?: number | null;
  created_at: string;
}

function accountFromRow(row: OwnerPortalAccountRow): OwnerPortalAccount {
  return {
    id: row.id,
    ownerId: row.owner_id,
    role: row.role ?? "titular",
    sharePercent: row.share_percent ?? null,
    createdAt: row.created_at,
  };
}

async function linkCurrentOwnerAccount(token: string): Promise<OwnerPortalAccount> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Supabase não configurado");
  const { data, error } = await client.rpc("owner_account_link", { p_token: token });
  if (error) throw error;
  return accountFromRow(data as OwnerPortalAccountRow);
}

/** Cria ou reutiliza a conta e conclui o vínculo usando o mesmo convite. */
export async function createOwnerAccountAndLink(
  email: string,
  password: string,
  token: string,
): Promise<OwnerAccountSetupResult> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Supabase não configurado");

  const normalizedEmail = email.trim().toLowerCase();
  const { data: signUpData, error: signUpError } = await client.auth.signUp({
    email: normalizedEmail,
    password,
    options: { emailRedirectTo: window.location.href },
  });

  let session = signUpData.session;
  if (signUpError) {
    const repeatedSignup =
      signUpError.code === "user_already_exists" ||
      signUpError.message.toLocaleLowerCase("pt-BR").includes("already registered");
    if (!repeatedSignup) throw signUpError;

    const { data: signInData, error: signInError } = await client.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (signInError) throw signInError;
    session = signInData.session;
  }

  if (!session) {
    return { status: "confirmation_required", session: null, account: null };
  }

  const account = await linkCurrentOwnerAccount(token);
  return { status: "linked", session, account };
}

export async function ownerSignInWithPassword(email: string, password: string): Promise<Session> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Supabase não configurado");
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error("Login não retornou sessão");
  return data.session;
}

export async function ownerSignOut(): Promise<void> {
  const client = getSupabaseBrowserClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function getCurrentOwnerSession(): Promise<Session | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

/** A própria conta do proprietário logado — RLS só deixa ver `id = auth.uid()`. */
export async function getOwnerPortalAccount(userId?: string): Promise<OwnerPortalAccount | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const verifiedUserId = userId ?? (await client.auth.getUser()).data.user?.id;
  if (!ownerSessionId.safeParse(verifiedUserId).success) return null;
  const { data, error } = await client
    .from("owner_portal_accounts")
    .select("id,owner_id,role,share_percent,created_at,owner_records!inner(id,lifecycle_status)")
    .eq("id", verifiedUserId)
    .maybeSingle();
  if (error) throw error;
  const row = eligibleOwnerAccount.safeParse(data);
  if (!row.success || row.data.id !== verifiedUserId || !row.data.created_at) return null;
  return accountFromRow({
    ...row.data,
    created_at: row.data.created_at,
    share_percent: row.data.share_percent ?? null,
  });
}

export interface OwnerAuthState {
  status: "loading" | "not_required" | "authenticated" | "unauthenticated" | "unlinked" | "error";
  session: Session | null;
  account: OwnerPortalAccount | null;
  message?: string;
  retry: () => void;
}

export function useOwnerSession(): OwnerAuthState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<OwnerAuthState>({
    status: isSupabaseConfigured() ? "loading" : "not_required",
    session: null,
    account: null,
    retry: () => setAttempt((value) => value + 1),
  });

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let cancelled = false;
    let revision = 0;
    let userId: string | null = null;
    const client = getSupabaseBrowserClient();
    if (!client) return;

    const retry = () => setAttempt((value) => value + 1);
    const fail = (session: Session | null) =>
      setState({
        status: "error",
        session,
        account: null,
        message: "Não foi possível confirmar seu acesso agora.",
        retry,
      });
    const load = async (session: Session, current: number) => {
      if (cancelled || current !== revision) return;
      try {
        const account = await getOwnerPortalAccount(session.user.id);
        if (cancelled || current !== revision) return;
        if (!account) {
          setState({
            status: "unlinked",
            session,
            account: null,
            message: "Esta conta não possui um vínculo disponível para o portal.",
            retry,
          });
          return;
        }
        setState({ status: "authenticated", session, account, retry });
      } catch {
        if (!cancelled && current === revision) fail(session);
      }
    };
    const apply = (session: Session | null) => {
      if (cancelled) return;
      // Invalidar a leitura anterior já no evento, antes de liberar o lock do Auth.
      const current = ++revision;
      if (!session) {
        userId = null;
        setState({ status: "unauthenticated", session: null, account: null, retry });
        return;
      }
      if (userId !== session.user.id) {
        userId = session.user.id;
        setState({ status: "loading", session: null, account: null, retry });
      }
      setTimeout(() => void load(session, current), 0);
    };
    void getCurrentOwnerSession().then(
      (session) => {
        if (revision === 0) apply(session);
      },
      () => {
        if (!cancelled && revision === 0) fail(null);
      },
    );
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, session) => apply(session));
    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [attempt]);

  return state;
}

export { isSupabaseConfigured };
