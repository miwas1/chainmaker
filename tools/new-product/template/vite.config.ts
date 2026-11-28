import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // KIT_PERSIST_DIR lets browser tests use a throwaway local D1/R2 state.
    cloudflare({
      persistState: process.env.KIT_PERSIST_DIR ? { path: process.env.KIT_PERSIST_DIR } : true,
    }),
  ],
});
