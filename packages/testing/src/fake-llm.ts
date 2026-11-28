import type { DriverRequest, DriverResult, ModelDriver } from "@kit/llm";

export type ScriptedAnswer = DriverResult | Error;

export interface ScriptRule {
  /** Which requests this rule answers. */
  match: (request: DriverRequest) => boolean | Promise<boolean>;
  respond: (request: DriverRequest) => ScriptedAnswer | Promise<ScriptedAnswer>;
  /** Answer at most this many times (default unlimited). */
  times?: number;
}

export interface ScriptedDriver extends ModelDriver {
  /** Every request received, in order. */
  readonly calls: DriverRequest[];
}

/**
 * Scripted fake model for tests and for everything until API keys exist. Rules are tried in
 * order; the first that matches answers. An unmatched request throws, so tests fail loudly.
 */
export function createScriptedDriver(rules: ScriptRule[]): ScriptedDriver {
  const calls: DriverRequest[] = [];
  const used = new Map<ScriptRule, number>();
  return {
    calls,
    async call(request) {
      calls.push(request);
      for (const rule of rules) {
        const count = used.get(rule) ?? 0;
        if (rule.times !== undefined && count >= rule.times) continue;
        if (!(await rule.match(request))) continue;
        used.set(rule, count + 1);
        const answer = await rule.respond(request);
        if (answer instanceof Error) throw answer;
        return answer;
      }
      throw new Error(`Scripted model has no rule for step "${request.meta.step}"`);
    },
  };
}

/** An answer carrying a structured object, with nominal token counts. */
export function objectAnswer(object: unknown, tokens = { input: 1200, output: 300 }): DriverResult {
  return { object, inputTokens: tokens.input, outputTokens: tokens.output };
}

export function textAnswer(text: string, tokens = { input: 200, output: 20 }): DriverResult {
  return { text, inputTokens: tokens.input, outputTokens: tokens.output };
}

export const matchStep =
  (prefix: string) =>
  (request: DriverRequest): boolean =>
    request.meta.step.startsWith(prefix);

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** SHA-256 of every file part in a request, for scripting answers per document. */
export async function fileHashes(request: DriverRequest): Promise<string[]> {
  return Promise.all(request.parts.flatMap((p) => (p.type === "file" ? [sha256Hex(p.data)] : [])));
}

/** All text parts joined, for scripting answers to spreadsheet/email (text) inputs. */
export function textOf(request: DriverRequest): string {
  return request.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
}
