import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useParams,
} from "@tanstack/react-router";
import { type CSSProperties, type ReactElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, useAppInfo } from "./api";
import { BillingView } from "./billing";
import { ErrorState, Spinner } from "./components/primitives";
import { type CustomComponents, CustomComponentsContext } from "./panels";
import {
  AcceptInvitationPage,
  ForgotPasswordPage,
  HomePage,
  LegalPage,
  PublicShell,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
  usePublicInfo,
} from "./public";
import { ReplayView } from "./replay";
import { ReviewView } from "./review";
import { SettingsView } from "./settings";
import type { AppInfo } from "./types";
import { IntakeView, PermissionDenied, ReferenceView, RunsView, Shell, UsageView } from "./views";

/** CSS variables from the manifest's branding: one accent colour themes the whole app. */
export function brandingStyle(accent: string): CSSProperties {
  return { "--accent": accent, "--accent-soft": `${accent}1f` } as CSSProperties;
}

type Session =
  | { state: "loading" }
  | { state: "signed-in"; app: AppInfo }
  | { state: "signed-out" }
  | { state: "error"; message: string };

/** One request decides everything: GET /api/app is 401/403 when signed out or without an org. */
function useSession(): Session {
  const query = useAppInfo();
  if (query.data) return { state: "signed-in", app: query.data };
  if (query.data === null) return { state: "signed-out" };
  if (query.error) return { state: "error", message: (query.error as Error).message };
  return { state: "loading" };
}

function Root() {
  const session = useSession();
  const publicInfo = usePublicInfo();
  if (session.state === "loading")
    return (
      <div className="p-8">
        <Spinner />
      </div>
    );
  if (session.state === "error")
    return (
      <div className="p-8">
        <ErrorState message={session.message} />
      </div>
    );
  if (session.state === "signed-out") {
    const accent = publicInfo.data?.branding.accent ?? "#0f766e";
    if (publicInfo.data) document.title = publicInfo.data.branding.name;
    return (
      <div style={brandingStyle(accent)} className="kit-app">
        <PublicShell>
          <Outlet />
        </PublicShell>
      </div>
    );
  }
  const { app } = session;
  document.title = app.manifest.branding.name;
  return (
    <div style={brandingStyle(app.manifest.branding.accent)} className="kit-app">
      <Shell app={app}>
        <Outlet />
      </Shell>
    </div>
  );
}

function allowed(app: AppInfo, view: string): boolean {
  return app.manifest.nav.some((n) => n.view === view);
}

/** App pages: signed-out visitors go to sign-in and come back afterwards. */
function AppOnly({ view, render }: { view?: string; render: (app: AppInfo) => ReactElement }) {
  const session = useSession();
  if (session.state === "signed-out")
    return <Navigate to="/sign-in" search={{ next: window.location.pathname } as never} />;
  if (session.state !== "signed-in") return null;
  if (view && !allowed(session.app, view)) return <PermissionDenied />;
  return render(session.app);
}

/** Sign-in and sign-up pages: signed-in users go to the app. */
function PublicOnly({ children }: { children: ReactElement }) {
  const session = useSession();
  if (session.state === "signed-in") return <Navigate to="/" />;
  return children;
}

function HomeOrRuns() {
  const session = useSession();
  if (session.state === "signed-in") {
    return allowed(session.app, "runs") ? <RunsView app={session.app} /> : <PermissionDenied />;
  }
  return session.state === "signed-out" ? <HomePage /> : null;
}

function ReviewRoute() {
  const { runId } = useParams({ strict: false }) as { runId: string };
  return <AppOnly render={(app) => <ReviewView key={runId} app={app} runId={runId} />} />;
}

function ReferenceRoute() {
  const { set } = useParams({ strict: false }) as { set: string };
  return (
    <AppOnly view="reference" render={(app) => <ReferenceView key={set} app={app} set={set} />} />
  );
}

function AcceptRoute() {
  const { invitationId } = useParams({ strict: false }) as { invitationId: string };
  const session = useSession();
  return (
    <AcceptInvitationPage invitationId={invitationId} signedIn={session.state === "signed-in"} />
  );
}

const IntakeRoute = () => <AppOnly view="intake" render={(app) => <IntakeView app={app} />} />;
const UsageRoute = () => <AppOnly view="usage" render={() => <UsageView />} />;
const BillingRoute = () => <AppOnly view="billing" render={(app) => <BillingView app={app} />} />;
const ReplayRoute = () => <AppOnly view="replay" render={(app) => <ReplayView app={app} />} />;
const SettingsRoute = () => (
  <AppOnly view="settings" render={(app) => <SettingsView app={app} />} />
);
const SignInRoute = () => (
  <PublicOnly>
    <SignInPage />
  </PublicOnly>
);
const SignUpRoute = () => (
  <PublicOnly>
    <SignUpPage />
  </PublicOnly>
);
const TermsRoute = () => <LegalPage kind="terms" />;
const PrivacyRoute = () => <LegalPage kind="privacy" />;

const rootRoute = createRootRoute({ component: Root });
const route = (path: string, component: () => ReactElement | null) =>
  createRoute({ getParentRoute: () => rootRoute, path, component });

const routes = [
  route("/", HomeOrRuns),
  route("/new", IntakeRoute),
  route("/runs/$runId", ReviewRoute),
  route("/reference/$set", ReferenceRoute),
  route("/usage", UsageRoute),
  route("/settings", SettingsRoute),
  route("/billing", BillingRoute),
  route("/replay", ReplayRoute),
  route("/sign-in", SignInRoute),
  route("/sign-up", SignUpRoute),
  route("/forgot-password", ForgotPasswordPage),
  route("/reset-password", ResetPasswordPage),
  route("/accept-invitation/$invitationId", AcceptRoute),
  route("/terms", TermsRoute),
  route("/privacy", PrivacyRoute),
];

export interface MountOptions {
  /** Product-specific panels, referenced by `{ type: "custom", component: "<name>" }`. */
  components?: CustomComponents;
  rootId?: string;
}

/** Mounts the whole product interface: public pages, then the app rendered from GET /api/app. */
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
