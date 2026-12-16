/** Sessão do time interno. O perfil governa a interface. A autorização permanece no servidor. */
import type { Session } from "@supabase/supabase-js";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  getSupabaseBrowserClient,
  isLocalAdminSandbox,
  isSupabaseConfigured,
} from "../api/supabase-client";
import { canAccessModule } from "../../config/navigation";
import type { AdminProfile } from "../../types/admin";

interface AdminProfileRow {
  id: string;
  full_name: string;
  role: AdminProfile["role"];
  active: boolean;
}

function profileFromRow(row: AdminProfileRow): AdminProfile {
  return { id: row.id, fullName: row.full_name, role: row.role, active: row.active };
}

export async function signInWithPassword(email: string, password: string): Promise<Session> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Supabase não configurado");
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error("Login não retornou sessão");
  return data.session;
}

export async function signOut(): Promise<void> {
  const client = getSupabaseBrowserClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export async function getCurrentSession(): Promise<Session | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(callback: (session: Session | null) => void): () => void {
  const client = getSupabaseBrowserClient();
  if (!client) return () => {};
  const {
    data: { subscription },
  } = client.auth.onAuthStateChange((_event, session) => callback(session));
  return () => subscription.unsubscribe();
}

export async function getAdminProfile(userId: string): Promise<AdminProfile | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const { data, error } = await client
    .from("admin_profiles")
    .select("id, full_name, role, active")
    .eq("id", userId)
    .maybeSingle<AdminProfileRow>();
  if (error) throw error;
  if (!data) return null;
  if (
    data.id !== userId ||
    typeof data.active !== "boolean" ||
    typeof data.full_name !== "string"
  ) {
    throw new Error("Não foi possível confirmar o perfil da equipe.");
  }
  return profileFromRow(data);
}

/**
 * Só funciona (via RLS — migration 0008) se `admin_profiles` ainda
 * estiver vazia. Falha silenciosamente (retorna `null`) caso contrário:
 * a conta no Supabase Auth foi criada, mas precisa ser liberada por um
 * `super_admin` existente antes de acessar o Admin.
 */
export async function tryBootstrapFirstSuperAdmin(
  userId: string,
  fullName: string,
): Promise<AdminProfile | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  const { data, error } = await client
    .from("admin_profiles")
    .insert({ id: userId, full_name: fullName, role: "super_admin" })
    .select()
    .maybeSingle<AdminProfileRow>();
  if (error || !data) return null;
  return profileFromRow(data);
}

/** A consulta direta à tabela seria filtrada por RLS. Só o sinal positivo da 0008 é válido. */
export async function canBootstrapAdmin(): Promise<boolean> {
  const client = getSupabaseBrowserClient();
  if (!client) return false;
  const { data, error } = await client.rpc("admin_profiles_is_empty");
  return !error && data === true;
}

export async function signUp(
  email: string,
  password: string,
  fullName: string,
): Promise<{ session: Session | null; bootstrapped: boolean }> {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Supabase não configurado");
  if (!(await canBootstrapAdmin())) throw new Error("O primeiro acesso não está disponível.");
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  let bootstrapped = false;
  if (data.session && data.user && data.session.user.id === data.user.id) {
    const profile = await tryBootstrapFirstSuperAdmin(data.user.id, fullName);
    bootstrapped = profile !== null;
  }
  return { session: data.session, bootstrapped };
}

export type AuthStatus =
  | "loading"
  | "not_required"
  | "authenticated"
  | "unauthenticated"
  | "error"
  | "inactive"
  | "missing_profile"
  | "not_configured";

export interface AuthState {
  status: AuthStatus;
  session: Session | null;
  profile: AdminProfile | null;
}

/** `true` quando o app deveria mostrar a tela de login/gate de autenticação. */
export function requiresLoginGate(state: AuthState): boolean {
  return state.status === "unauthenticated";
}

const AuthSessionContext = createContext<AuthState | null>(null);

/** One subscription per browser tree, never a shared server session. */
export function AuthSessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({
    status: isSupabaseConfigured()
      ? "loading"
      : isLocalAdminSandbox()
        ? "not_required"
        : "not_configured",
    session: null,
    profile: null,
  });

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let cancelled = false;
    let lastToken: string | null | undefined;
    let lastUserId: string | null | undefined;
    let revision = 0;
    let lastRole: AdminProfile["role"] | undefined;
    const clearCache = () => {
      void queryClient.cancelQueries();
      queryClient.clear();
      lastRole = undefined;
    };

    const apply = async (session: Session | null) => {
      const token = session?.access_token ?? null;
      if (cancelled || token === lastToken) return;
      lastToken = token;
      const currentRevision = ++revision;
      const userId = session?.user.id ?? null;
      if (lastUserId !== undefined && userId !== lastUserId) {
        clearCache();
        setState({ status: session ? "loading" : "unauthenticated", session: null, profile: null });
      }
      lastUserId = userId;
      if (!session) {
        if (!cancelled) setState({ status: "unauthenticated", session: null, profile: null });
        return;
      }
      try {
        const profile = await getAdminProfile(session.user.id);
        if (cancelled || revision !== currentRevision) return;
        const status =
          !profile || !canAccessModule("dashboard", profile.role)
            ? "missing_profile"
            : !profile.active
              ? "inactive"
              : "authenticated";
        const allowed = status === "authenticated" ? profile : null;
        if (lastRole && lastRole !== allowed?.role) clearCache();
        lastRole = allowed?.role;
        setState({ status, session, profile: allowed });
      } catch {
        if (cancelled || revision !== currentRevision) return;
        if (lastRole) clearCache();
        setState({ status: "error", session, profile: null });
      }
    };

    // Uma notificação mais recente prevalece sobre a leitura inicial atrasada.
    void getCurrentSession().then(
      (session) => {
        if (revision === 0) void apply(session);
      },
      () => {
        if (!cancelled && revision === 0)
          setState({ status: "error", session: null, profile: null });
      },
    );
    const unsubscribe = onAuthStateChange((session) => {
      // Avoid network reads inside the auth client's callback lock.
      queueMicrotask(() => void apply(session));
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [queryClient]);

  return createElement(AuthSessionContext.Provider, { value: state }, children);
}

export function useAuthSession(): AuthState {
  const state = useContext(AuthSessionContext);
  if (!state) throw new Error("AuthSessionProvider ausente");
  return state;
}
