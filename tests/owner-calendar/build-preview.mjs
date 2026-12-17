// Gera só o pacote privado de demonstração. Não altera o site operacional.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
const directory = "dist/owner-calendar-preview";
const logo = await readFile("public/apple-touch-icon.png", "base64");
await build({
  configFile: false,
  publicDir: false,
  plugins: [
    react(),
    tailwind(),
    {
      name: "preview-logo",
      enforce: "pre",
      load(id) {
        if (id.endsWith(".asset.json") && id.includes("/stayo-logo-"))
          return JSON.stringify({ url: "data:image/png;base64," + logo });
      },
    },
  ],
  resolve: { alias: { "@": resolve("src") } },
  build: {
    outDir: directory,
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: "tests/owner-calendar/preview.tsx",
      output: { entryFileNames: "calendario.js", assetFileNames: "calendario.[ext]" },
    },
  },
});
const js = await readFile(directory + "/calendario.js", "utf8");
if (/\/api\/owner|OWNER_CALENDAR_|SUPABASE_|__Host-stayo|X-Owner-Subject/.test(js))
  throw new Error("Dependência operacional inesperada");
await writeFile(
  directory + "/index.html",
  `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self' 'unsafe-inline'; img-src data:; script-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>Calendário dos imóveis · Prévia privada Stayo</title>
<link rel="stylesheet" href="/calendario.css"><script type="module" src="/calendario.js"></script>
</head><body><div id="preview"></div></body></html>`,
);
