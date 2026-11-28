// Types the Worker's own exports for `cloudflare:workers` (used by runtime tests).

import type { D1Migration } from "cloudflare:test";
import type { KitEnv } from "@kit/server";

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./test/worker/entry");
    }
    interface Env extends KitEnv {
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
