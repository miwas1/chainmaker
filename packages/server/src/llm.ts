import {
  createLlm,
  createRecorder,
  type DriverResult,
  type Llm,
  type Logger,
  llmConfigFromEnv,
  type ModelDriver,
  memoryCacheStore,
} from "@kit/llm";
import type { OrgData } from "./data";
import type { KitEnv } from "./env";

/** Recorded model responses keyed by cache key, or a loader (e.g. a lazy import.meta.glob). */
export type Recordings =
  | Record<string, DriverResult>
  | Record<string, () => Promise<unknown>>
  | (() => Promise<Record<string, DriverResult>>);

export interface LlmOptions {
  /** Used when LLM_MODE=replay (local development and tests). */
  recordings?: Recordings;
  /** Overrides the live driver (tests). */
  driver?: ModelDriver;
}

const keyFromPath = (path: string) =>
  path
    .split("/")
    .pop()
    ?.replace(/\.json$/, "") ?? path;

async function loadRecordings(recordings: Recordings): Promise<Record<string, DriverResult>> {
  const source = typeof recordings === "function" ? await recordings() : recordings;
  const out: Record<string, DriverResult> = {};
  for (const [path, value] of Object.entries(source)) {
    const resolved =
      typeof value === "function" ? await (value as () => Promise<unknown>)() : value;
    const result = (resolved as { default?: DriverResult }).default ?? (resolved as DriverResult);
    out[keyFromPath(path)] = result;
  }
  return out;
}

/** Builds the model client for one run: usage goes to llm_calls in the org's database. */
export async function llmFor(
  env: KitEnv,
  data: OrgData,
  logger: Logger,
  options: LlmOptions = {},
): Promise<Llm> {
  const settings = await data.settings.get();
  const config = llmConfigFromEnv(env, settings?.gatewayLogPayloads ? { logPayloads: true } : {});
  const onUsage = (record: Parameters<OrgData["llmCalls"]["record"]>[0]) =>
    data.llmCalls.record(record);
  if (env.LLM_MODE === "replay") {
    if (!options.recordings)
      throw new Error("LLM_MODE=replay needs recordings (local development and tests only)");
    const store = memoryCacheStore(await loadRecordings(options.recordings));
    return createLlm(config, { recorder: createRecorder("replay", store), onUsage, logger });
  }
  return createLlm(config, { driver: options.driver, onUsage, logger });
}
