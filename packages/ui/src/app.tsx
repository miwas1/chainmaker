import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useParams,
} from "@tanstack/react-router";
import { type CSSProperties, type ReactElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, useAppInfo } from "./api";
import { ErrorState, Spinner } from "./components/primitives";
import { type CustomComponents, CustomComponentsContext } from "./panels";
import { ReviewView } from "./review";
import type { AppInfo } from "./types";
import {
  IntakeView,
  PermissionDenied,
  ReferenceView,
  RunsView,
  SettingsView,
  Shell,
  UsageView,
} from "./views";

/** CSS variables from the manifest's branding: one accent colour themes the whole app. */
export function brandingStyle(accent: string): CSSProperties {
  return { "--accent": accent, "--accent-soft": `${accent}1f` } as CSSProperties;
}

function useApp(): AppInfo | null {
  return useAppInfo().data ?? null;
}

function allowed(app: AppInfo, view: string): boolean {
  return app.manifest.nav.some((n) => n.view === view) || view === "review";
}

function Root() {
  const query = useAppInfo();
  if (query.isLoading)
    return (
      <div className="p-8">
        <Spinner />
      </div>
    );
  if (query.error) {
    const err = query.error as ApiError;
    if (err.status === 401) {
      window.location.href = `/sign-in?next=${encodeURIComponent(window.location.pathname)}`;
      return (
        <div className="p-8">
          <Spinner label="Redirecting to sign in" />
        </div>
      );
    }
    return (
      <div className="p-8">
        <ErrorState message={err.message} />
      </div>
    );
  }
  const app = query.data as AppInfo;
  document.title = app.manifest.branding.name;
  return (
    <div style={brandingStyle(app.manifest.branding.accent)} className="kit-app">
      <Shell app={app}>
        <Outlet />
      </Shell>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Root });

function Guarded({ view, render }: { view: string; render: (app: AppInfo) => ReactElement }) {
  const app = useApp();
  if (!app) return null;
  return allowed(app, view) ? render(app) : <PermissionDenied />;
}

const RunsRoute = () => <Guarded view="runs" render={(app) => <RunsView app={app} />} />;
const IntakeRoute = () => <Guarded view="intake" render={(app) => <IntakeView app={app} />} />;
const UsageRoute = () => <Guarded view="usage" render={() => <UsageView />} />;
const SettingsRoute = () => (
  <Guarded view="settings" render={(app) => <SettingsView app={app} />} />
);

const routes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: RunsRoute,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/new",
    component: IntakeRoute,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/runs/$runId",
    component: function Review() {
      const app = useApp();
      const { runId } = useParams({ strict: false }) as { runId: string };
      return app ? <ReviewView key={runId} app={app} runId={runId} /> : null;
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/reference/$set",
    component: function Reference() {
      const app = useApp();
      const { set } = useParams({ strict: false }) as { set: string };
      if (!app) return null;
      return allowed(app, "reference") ? (
        <ReferenceView key={set} app={app} set={set} />
      ) : (
        <PermissionDenied />
      );
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/usage",
    component: UsageRoute,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    component: SettingsRoute,
  }),
];

export interface MountOptions {
  /** Product-specific panels, referenced by `{ type: "custom", component: "<name>" }`. */
  components?: CustomComponents;
  rootId?: string;
}

/** Mounts the whole product interface, rendered from the manifest served by GET /api/app. */
export function mountProductApp(options: MountOptions = {}): void {
  const element = document.getElementById(options.rootId ?? "root");
  if (!element) throw new Error(`Missing #${options.rootId ?? "root"}`);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
  const router = createRouter({ routeTree: rootRoute.addChildren(routes), defaultPreload: false });
  createRoot(element).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <CustomComponentsContext.Provider value={options.components ?? {}}>
          <RouterProvider router={router} />
        </CustomComponentsContext.Provider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
