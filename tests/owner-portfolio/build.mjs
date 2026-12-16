// Executar da raiz do repositório. Sem servidor HTTP, credenciais ou leitura de .env.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";
import react from "@vitejs/plugin-react";
const png = readFileSync("public/apple-touch-icon.png").toString("base64");
const result = await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  resolve: { alias: { "@": resolve("src") } },
  plugins: [
    {
      name: "owner-preview-offline-logo",
      enforce: "pre",
      load(id) {
        if (id.endsWith("stayo-logo-square-green.png.asset.json"))
          return JSON.stringify({ url: "data:image/png;base64," + png });
      },
    },
    react(),
    tailwind(),
  ],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    lib: {
      entry: resolve("tests/owner-portfolio/preview.tsx"),
      name: "PortfolioDemo",
      formats: ["iife"],
    },
    write: false,
    cssCodeSplit: false,
    minify: true,
  },
});
const { output } = Array.isArray(result) ? result[0] : result;
const js = output.find((f) => f.type === "chunk").code;
const css = output.find((f) => f.fileName.endsWith(".css")).source;
if (!js.includes(png) || !css.includes("op-portfolio"))
  throw Error("Verifique a marca e o CSS locais.");
// Pacotes opcionais @fontsource-variable para uma cópia integralmente offline.
const faces = [];
const notices = [];
if (process.env.OWNER_PREVIEW_FONTS) {
  for (const name of ["Figtree", "Outfit"]) {
    const folder = resolve(process.env.OWNER_PREVIEW_FONTS, name.toLowerCase());
    const font = readFileSync(
      resolve(folder, "files", name.toLowerCase() + "-latin-wght-normal.woff2"),
    ).toString("base64");
    notices.push(readFileSync(resolve(folder, "LICENSE"), "utf8"));
    faces.push(
      `@font-face{font-family:${name};font-weight:100 900;src:url(data:font/woff2;base64,${font}) format("woff2")}`,
    );
  }
}
const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>Portal do proprietário · Prévia de navegação</title>
<!--${notices.join("\n").replaceAll("--", "—")}--><style>${faces.join("")}${css}</style></head><body><div id="root"></div>
<script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
mkdirSync("dist/owner-portfolio", { recursive: true });
writeFileSync("dist/owner-portfolio/Portal-Stayo-Previa.html", html);
