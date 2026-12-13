import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isLocalAdminSandbox } from "./supabase-client";

describe("adaptador local sem sessão", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("recusa uma build de produção sem configuração", () => {
    vi.stubEnv("DEV", false);
    expect(isLocalAdminSandbox()).toBe(false);
  });
  it("permite o servidor local sem integração configurada", () => {
    vi.stubEnv("DEV", true);
    expect(isLocalAdminSandbox()).toBe(true);
  });
  it.each(["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_ANON_KEY"])(
    "não usa armazenamento de teste com configuração parcial em %s",
    (key) => {
      vi.stubEnv("DEV", true);
      vi.stubEnv(key, "simulado");
      expect(isLocalAdminSandbox()).toBe(false);
    },
  );
});
