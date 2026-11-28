import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CacheStore } from "./recorder";
import type { DriverResult } from "./types";

/** File-backed recording cache: one JSON file per key under `dir` (fixtures/llm-cache/). */
export function fsCacheStore(dir: string): CacheStore {
  return {
    async get(key) {
      try {
        return JSON.parse(await readFile(path.join(dir, `${key}.json`), "utf8")) as DriverResult;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    },
    async put(key, value) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${key}.json`), `${JSON.stringify(value, null, 2)}\n`);
    },
  };
}
