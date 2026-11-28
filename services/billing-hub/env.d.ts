import type { D1Migration } from "cloudflare:test";
import type { HubEnv } from "./src/env";

declare global {
  namespace Cloudflare {
    interface Env extends HubEnv {
      HUB_MIGRATIONS: D1Migration[];
    }
  }
}
