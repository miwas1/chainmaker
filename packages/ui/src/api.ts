import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AppInfo,
  Item,
  PreparedDoc,
  ReferenceInfo,
  ReferenceRowInfo,
  Run,
  RunDetail,
  UsageInfo,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Small typed fetch client for `/api`. Errors carry the server's plain-language message. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { credentials: "same-origin", ...init });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok)
    throw new ApiError(body.message ?? `Request failed (${res.status})`, res.status, body.error);
  return body;
}

export const postJson = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const PROCESSING = new Set(["received", "processing"]);

export const keys = {
  app: ["app"] as const,
  runs: ["runs"] as const,
  run: (id: string) => ["run", id] as const,
  reference: (set: string, q: string) => ["reference", set, q] as const,
  referenceRow: (set: string, id: string) => ["reference-row", set, id] as const,
  prepared: (id: string) => ["prepared", id] as const,
  usage: ["usage"] as const,
};

/** The signed-in user's app info, or null when signed out (401) or without an organisation (403). */
export const useAppInfo = () =>
  useQuery({
    queryKey: keys.app,
    queryFn: () =>
      api<AppInfo>("/app").catch((error: unknown) => {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403))
          return null;
        throw error;
      }),
    staleTime: 60_000,
  });

export const useRuns = () =>
  useQuery({
    queryKey: keys.runs,
    queryFn: () => api<{ runs: Run[] }>("/runs").then((r) => r.runs),
    refetchInterval: (q) => (q.state.data?.some((r) => PROCESSING.has(r.status)) ? 2000 : false),
  });

/** Polls while the run is processing (no WebSockets in v1). */
export const useRun = (id: string) =>
  useQuery({
    queryKey: keys.run(id),
    queryFn: () => api<RunDetail>(`/runs/${id}`),
    refetchInterval: (q) =>
      q.state.data && PROCESSING.has(q.state.data.run.status) ? 1500 : false,
  });

export const useReference = (set: string, q = "") =>
  useQuery({
    queryKey: keys.reference(set, q),
    queryFn: () =>
      api<ReferenceInfo>(`/reference/${set}?limit=200${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  });

export const useReferenceRow = (rowId: string | undefined) =>
  useQuery({
    queryKey: keys.referenceRow("", rowId ?? ""),
    queryFn: () => api<ReferenceRowInfo>(`/reference-rows/${rowId}`),
    enabled: !!rowId,
  });

export const usePrepared = (documentId: string | undefined) =>
  useQuery({
    queryKey: keys.prepared(documentId ?? ""),
    queryFn: () => api<PreparedDoc>(`/documents/${documentId}/prepared`),
    enabled: !!documentId,
    staleTime: Number.POSITIVE_INFINITY,
  });

export const useUsage = () =>
  useQuery({ queryKey: keys.usage, queryFn: () => api<UsageInfo>("/usage") });

export interface ItemPatch {
  set?: Record<string, unknown>;
  status?: "approved" | "rejected" | "proposed";
  resolveFlags?: number[];
  note?: string;
}

/** Item edits save optimistically: the screen updates at once and rolls back on error. */
export function useItemMutation(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, patch }: { itemId: string; patch: ItemPatch }) =>
      api<{ item: Item }>(`/runs/${runId}/items/${itemId}`, postJson(patch, "PATCH")),
    onMutate: async ({ itemId, patch }) => {
      await qc.cancelQueries({ queryKey: keys.run(runId) });
      const previous = qc.getQueryData<RunDetail>(keys.run(runId));
      if (previous) {
        qc.setQueryData<RunDetail>(keys.run(runId), {
          ...previous,
          items: previous.items.map((item) => {
            if (item.id !== itemId) return item;
            let data = item.data as Record<string, unknown>;
            if (patch.set) data = { ...data, ...patch.set };
            const at = new Date().toISOString();
            const flags = item.flags.map((f, i) =>
              (patch.resolveFlags?.includes(i) || (f.path && patch.set && f.path in patch.set)) &&
              !f.resolved
                ? { ...f, resolved: { by: "me", at } }
                : f,
            );
            const status = patch.set
              ? "edited"
              : patch.status === "approved" && item.status === "edited"
                ? "edited"
                : (patch.status ?? item.status);
            return { ...item, data, flags, status };
          }),
        });
      }
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(keys.run(runId), ctx.previous);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.run(runId) }),
  });
}

export function useRunAction(runId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<unknown>(`/runs/${runId}${path}`, postJson(body ?? {})),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.run(runId) });
      void qc.invalidateQueries({ queryKey: keys.runs });
    },
  });
}
