import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Local development runs under the same Vite plugin as the products, so their service
// bindings find the hub in the shared local dev registry.
export default defineConfig({
  plugins: [
    cloudflare({
      persistState: process.env.KIT_PERSIST_DIR ? { path: process.env.KIT_PERSIST_DIR } : true,
    }),
  ],
});
