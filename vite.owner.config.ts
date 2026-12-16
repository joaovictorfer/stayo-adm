import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

// O documento HTTP é neutro. Apenas estes recursos estáticos ficam no CDN.
export default defineConfig({
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": resolve("src") } },
  build: {
    outDir: "public/owner-assets",
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: "src/components/portal/OwnerCalendarApp.tsx",
      output: { entryFileNames: "portal.js", assetFileNames: "portal.[ext]" },
    },
  },
});
