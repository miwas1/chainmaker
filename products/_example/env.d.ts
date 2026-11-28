// Types the Worker's own exports for `cloudflare:workers` (used by runtime tests).
declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./worker");
    }
  }
}

export {};
