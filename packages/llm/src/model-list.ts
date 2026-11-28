import type { LlmConfig } from "./config";
import type { Provider } from "./models";

/**
 * Lists the model IDs a provider key can use, from the provider's own model-list endpoint.
 * Direct API only (needs the provider key). Used by `pnpm llm:smoke` to confirm the IDs in
 * models.ts exist.
 */
export async function listProviderModels(
  config: LlmConfig,
  provider: Provider,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const ids: string[] = [];
  if (provider === "anthropic") {
    if (!config.anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is required to list models");
    let after: string | undefined;
    for (let page = 0; page < 20; page++) {
      const url = new URL("https://api.anthropic.com/v1/models");
      url.searchParams.set("limit", "1000");
      if (after) url.searchParams.set("after_id", after);
      const res = await fetchImpl(url, {
        headers: { "x-api-key": config.anthropicApiKey, "anthropic-version": "2023-06-01" },
      });
      if (!res.ok) throw new Error(`Anthropic model list failed: HTTP ${res.status}`);
      const body = (await res.json()) as {
        data: { id: string }[];
        has_more?: boolean;
        last_id?: string;
      };
      ids.push(...body.data.map((m) => m.id));
      if (!body.has_more || !body.last_id) break;
      after = body.last_id;
    }
    return ids;
  }
  if (!config.geminiApiKey) throw new Error("GEMINI_API_KEY is required to list models");
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    url.searchParams.set("pageSize", "1000");
    if (token) url.searchParams.set("pageToken", token);
    const res = await fetchImpl(url, { headers: { "x-goog-api-key": config.geminiApiKey } });
    if (!res.ok) throw new Error(`Gemini model list failed: HTTP ${res.status}`);
    const body = (await res.json()) as { models?: { name: string }[]; nextPageToken?: string };
    ids.push(...(body.models ?? []).map((m) => m.name.replace(/^models\//, "")));
    if (!body.nextPageToken) break;
    token = body.nextPageToken;
  }
  return ids;
}
