import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

import { hashTokenInBrowser, settle } from "./helpers";

// A recusa ocorre antes de carregar a jornada e pode ser testada com o adaptador local.
async function seedLink(
  page: Page,
  overrides: Partial<{
    expiresAt: string;
    revokedAt: string | null;
  }>,
  token: string,
): Promise<void> {
  const tokenHash = await hashTokenInBrowser(page, token);
  await page.evaluate(
    ({ tokenHash, overrides }) => {
      const now = new Date().toISOString();
      window.localStorage.setItem(
        "stayo-admin:owner-onboarding-links",
        JSON.stringify([
          {
            id: "e2e-link-1",
            implementationId: "e2e-impl-invite",
            ownerId: null,
            tokenHash,
            createdAt: now,
            createdBy: null,
            expiresAt: overrides.expiresAt ?? new Date(Date.now() + 7 * 86400_000).toISOString(),
            usedAt: null,
            revokedAt: overrides.revokedAt ?? null,
            lastAccessAt: null,
          },
        ]),
      );
    },
    { tokenHash, overrides },
  );
}

async function expectRejected(page: Page, title: string, guidance: string) {
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible({
    timeout: 20000,
  });
  await expect(page.getByText(guidance, { exact: true })).toBeVisible();
  await expect(page.locator("form, input, textarea, select")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /continuar|enviar|confirmar/i })).toHaveCount(0);
}

test("convite inexistente não abre o cadastro", async ({ page }) => {
  await page.goto("/portal/implantacao/token-que-nunca-existiu");
  await expectRejected(
    page,
    "Este acesso não está disponível",
    "Não conseguimos reconhecer este link. Peça um novo acesso à equipe STAYO.",
  );
});

for (const [status, title] of [
  ["expirado", "Este acesso venceu"],
  ["revogado", "Este acesso foi encerrado"],
] as const) {
  test(`convite ${status} é recusado sem abrir o cadastro`, async ({ page }) => {
    const token = `e2e-${status}`;
    await page.goto("/");
    await seedLink(
      page,
      status === "expirado"
        ? { expiresAt: new Date(Date.now() - 86400_000).toISOString() }
        : { revokedAt: new Date().toISOString() },
      token,
    );
    await page.goto(`/portal/implantacao/${token}`);
    await expectRejected(
      page,
      title,
      "Seus dados continuam protegidos. Peça um novo link à equipe STAYO para continuar.",
    );
  });
}

// A etapa de cadastro depende de uma proposta confirmada via RPC pública.
// O servidor padrão precisa continuar sem Supabase para os testes do adaptador local.
test.describe("Jornada com proposta confirmada", () => {
  test.describe.configure({ timeout: 90_000 });
  const origin = "http://127.0.0.1:8337";
  let server: ViteDevServer;
  test.beforeAll(async () => {
    server = await createServer({
      envFile: false,
      logLevel: "error",
      cacheDir: "node_modules/.vite-e2e-invites",
      server: { host: "127.0.0.1", port: 8337, strictPort: true, open: false },
      define: {
        "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(origin),
        "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
          "sb_publishable_e2e_simulada",
        ),
        "import.meta.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(""),
      },
    });
    await server.listen();
  });
  test.afterAll(async () => {
    await server?.close();
  });

  async function openInvitation(page: Page, used: boolean) {
    const token = used ? "e2e-used" : "e2e-valid";
    const now = new Date().toISOString();
    const implementationId = "11111111-1111-4111-8111-111111111111";
    const person = {
      fullName: "Proprietário Teste",
      document: "52998224725",
      phone: "11988887777",
      email: "cadastro@example.invalid",
      maritalStatus: "solteiro",
      profession: "Analista",
    };
    const snapshot = {
      schemaVersion: 1,
      implementationId,
      proposalId: "e2e-proposal",
      version: 1,
      publishedAt: now,
      opportunity: { code: "IMP-TESTE", title: "Imóvel Teste" },
      items: [],
      total: 0,
      commercialTerms: [],
      contractConditions: {},
      responsibilities: [],
      content: [],
      requiredSignatories: [],
    };
    const version = { proposalId: snapshot.proposalId, version: snapshot.version, snapshot };
    const replies: Record<string, unknown> = {
      owner_onboarding_resolve_token: {
        implementation_id: implementationId,
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        used_at: used ? now : null,
        revoked_at: null,
      },
      owner_journey_resolve_proposal: {
        current: { ...version, status: "accepted", publishedAt: now },
        confirmation: { ...version, confirmedAt: now, confirmedName: person.fullName },
        needsConfirmation: false,
        paidItems: {},
      },
      owner_onboarding_draft_resolve_v2: used
        ? {
            ...person,
            people: [person],
            submittedAt: now,
            currentStep: 5,
            bankName: "Banco Simulado",
            bankBranch: "0000",
            accountNumber: "00000",
            accountType: "checking",
            accountHolder: person.fullName,
            holderTaxId: person.document,
            pixType: "email",
            pixKey: person.email,
          }
        : null,
      owner_property_details_resolve_by_token: used
        ? {
            propertyCondominiumName: "Condomínio Teste",
            propertyUnit: "101",
            propertyBedrooms: 1,
            propertyBathrooms: 1,
            propertySuites: 0,
            propertyLavatories: 0,
          }
        : null,
      owner_platforms_resolve: {
        channels: ["airbnb"],
        allowedChannels: ["airbnb"],
        airbnbEmail: used ? person.email : null,
      },
      owner_inventory_resolve_by_token: { items: [] },
    };
    const unexpected: string[] = [];
    const reads = new Set<string>();
    await page.route("**/*", (route) => {
      const request = route.request();
      const { origin: host, pathname } = new URL(request.url());
      if (host === origin) {
        if (pathname.startsWith("/rest/v1/rpc/")) {
          const rpc = pathname.split("/").at(-1)!;
          if (
            request.method() === "POST" &&
            Object.hasOwn(replies, rpc) &&
            request.postDataJSON()?.p_token === token
          ) {
            reads.add(rpc);
            return route.fulfill({
              contentType: "application/json",
              body: JSON.stringify(replies[rpc]),
            });
          }
        } else if (request.method() === "GET") {
          if (pathname === "/rest/v1/implementation_projects") return route.fulfill({ json: [] });
          if (!/^\/(rest|api|_serverFn|auth)\//.test(pathname)) return route.continue();
        }
      }
      if (host === origin || request.method() !== "GET")
        unexpected.push(request.method() + " " + pathname);
      return route.abort();
    });
    await page.goto(`${origin}/portal/implantacao/${token}`);
    await expect
      .poll(() => [...reads], { timeout: 35_000 })
      .toEqual(expect.arrayContaining(Object.keys(replies)));
    await settle(page);
    expect(unexpected).toEqual([]);
  }

  test("convite já usado com cadastro concluído não reabre o formulário", async ({ page }) => {
    await openInvitation(page, true);
    await expect(page.getByRole("heading", { name: "Tudo certo por aqui" })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText("Cadastro concluído", { exact: true })).toBeVisible();
    await expect(page.locator("form, input, textarea, select")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Vamos confirmar seus dados" })).toHaveCount(0);
  });

  test("convite válido após a confirmação abre o formulário de cadastro", async ({ page }) => {
    await openInvitation(page, false);
    await expect(page.getByRole("heading", { name: "Vamos confirmar seus dados" })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText("Dados pessoais · 1 de 3")).toBeVisible();
    await expect(page.getByPlaceholder("Digite seu nome completo")).toBeEditable();
    await expect(page.getByPlaceholder("Digite seu CPF")).toBeEditable();
  });
});
