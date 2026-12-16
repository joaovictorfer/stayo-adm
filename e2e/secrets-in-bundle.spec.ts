import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Fase 18: nenhum segredo (service_role, credencial, token privado) pode
 * acabar no bundle que vai para o navegador — a regra do plano mestre é
 * "só VITE_SUPABASE_URL/VITE_SUPABASE_PUBLISHABLE_KEY são público-seguras,
 * nunca service_role em VITE_*". Este teste builda o app de verdade
 * (mesmo comando de produção) e varre a saída publicável procurando os
 * padrões que nunca deveriam aparecer ali.
 *
 * Não precisa de servidor (não usa `page`) — roda via Playwright só para
 * ficar junto do resto da suíte E2E da Fase 18, mas é puro Node.
 */

// Padrões de VALOR de segredo, não de string de biblioteca — ex:
// @supabase/supabase-js embute `e.startsWith('sb_secret_')` no próprio
// client-side (checagem de prefixo, não um segredo), então o padrão exige
// caracteres de chave de verdade depois do prefixo, nunca o prefixo cru.
const FORBIDDEN_PATTERNS: RegExp[] = [
  /"role"\s*:\s*"service_role"/i,
  /SUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*["'][^"']+["']/i,
  /sb_secret_[a-zA-Z0-9_-]{10,}/,
  /-----BEGIN[ A-Z]*PRIVATE KEY-----/,
];

function collectTextFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectTextFiles(full, out);
    else if (/\.(js|mjs|cjs|css|html|json|map)$/.test(entry)) out.push(full);
  }
  return out;
}

test("build de produção não inclui segredos nem a identificação da testemunha da minuta", () => {
  execSync("bun run build", { cwd: process.cwd(), stdio: "pipe" });

  const publicDir = join(process.cwd(), ".output", "public");
  const files = collectTextFiles(publicDir);
  expect(files.length).toBeGreaterThan(0);

  // Procurar os campos do modelo sem copiá-los para fixtures ou mensagens de erro.
  const { paragraphs } = JSON.parse(readFileSync("src/lib/contract-template-map.json", "utf8"));
  const name = paragraphs["175"].slice("Nome: ".length);
  const cpf = paragraphs["177"].slice("CPF: ".length);
  const identifiers: string[] = [name.toLowerCase(), cpf, cpf.replace(/\D/g, "")];
  expect(identifiers.every((value) => value.length > 0)).toBe(true);

  const offenders: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    const normalized = content.toLowerCase();
    if (identifiers.some((value) => normalized.includes(value))) {
      offenders.push(`${file} contém dados pessoais da minuta`);
    }
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.test(content)) offenders.push(`${file} matches ${pattern}`);
    }
  }
  expect(offenders).toEqual([]);
});
