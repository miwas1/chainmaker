import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const SKIP_DIRS = new Set(["node_modules", "dist", ".turbo", ".wrangler", "fixtures", "coverage"]);
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** Folders directly under `products/` that contain a package.json. */
export function productDirs(): string[] {
  const dir = path.join(repoRoot, "products");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter((p) => statSync(p).isDirectory() && existsSync(path.join(p, "package.json")));
}

/** Folders directly under `packages/` that contain a package.json. */
export function packageDirs(): string[] {
  const dir = path.join(repoRoot, "packages");
  return readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter((p) => statSync(p).isDirectory() && existsSync(path.join(p, "package.json")));
}

export function readPackageName(dir: string): string {
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { name: string };
  return pkg.name;
}

/** Every source file under `dir`, skipping dependencies, build output and fixtures. */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(current, entry.name));
      } else if (SOURCE_EXT.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        out.push(path.join(current, entry.name));
      }
    }
  };
  walk(dir);
  return out;
}
