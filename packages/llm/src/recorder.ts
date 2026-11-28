import type { DriverRequest, DriverResult, ModelDriver } from "./types";

/** Where recorded responses live. Node uses files under fixtures/llm-cache/; tests may use memory. */
export interface CacheStore {
  get(key: string): Promise<DriverResult | undefined>;
  put(key: string, value: DriverResult): Promise<void>;
}

/**
 * - `replay`: serve recorded responses and fail on a miss (default for tests; no keys needed).
 * - `record`: make live calls and save every response (LIVE_LLM=1).
 * - `live`: make live calls and save nothing (used for private fixtures).
 */
export type RecorderMode = "replay" | "record" | "live";

export class RecordingMissError extends Error {
  constructor(readonly key: string) {
    super(
      `No recorded model response for key ${key}. Re-run with LIVE_LLM=1 (needs API keys) to record it.`,
    );
    this.name = "RecordingMissError";
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Cache key: hash of model, system text, parts (files by content hash) and schema. */
export async function recordingKey(request: DriverRequest): Promise<string> {
  const parts = await Promise.all(
    request.parts.map(async (part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "file", mediaType: part.mediaType, sha256: await sha256Hex(part.data) },
    ),
  );
  const material = canonical({
    provider: request.provider,
    modelId: request.modelId,
    system: request.system,
    parts,
    jsonSchema: request.jsonSchema ?? null,
  });
  return sha256Hex(JSON.stringify(material));
}

export interface Recorder {
  readonly mode: RecorderMode;
  /** Wraps a live driver. In replay mode the live driver may be absent. */
  wrap(live: ModelDriver | undefined): ModelDriver & { lastFromCache(): boolean };
}

export function createRecorder(mode: RecorderMode, store: CacheStore): Recorder {
  return {
    mode,
    wrap(live) {
      let fromCache = false;
      return {
        lastFromCache: () => fromCache,
        async call(request) {
          const key = await recordingKey(request);
          if (mode === "replay") {
            const hit = await store.get(key);
            if (!hit) throw new RecordingMissError(key);
            fromCache = true;
            return hit;
          }
          if (!live) throw new Error(`Recorder in ${mode} mode needs a live driver`);
          fromCache = false;
          const result = await live.call(request);
          if (mode === "record") await store.put(key, result);
          return result;
        },
      };
    },
  };
}

/** In-memory store, for tests and for bundling a cache into Workers runtime tests. */
export function memoryCacheStore(initial: Record<string, DriverResult> = {}): CacheStore & {
  entries(): Record<string, DriverResult>;
} {
  const map = new Map(Object.entries(initial));
  return {
    async get(key) {
      return map.get(key);
    },
    async put(key, value) {
      map.set(key, value);
    },
    entries: () => Object.fromEntries(map),
  };
}

/** LIVE_LLM=1 records live calls; anything else replays. */
export function recorderModeFromEnv(env: { LIVE_LLM?: string }): RecorderMode {
  return env.LIVE_LLM === "1" ? "record" : "replay";
}
