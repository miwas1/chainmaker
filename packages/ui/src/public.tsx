import { minorDigits, moneyToDecimal } from "@kit/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { api, keys, postJson } from "./api";
import { Button, ErrorState, Spinner } from "./components/primitives";

/** Public product info (no sign-in needed) from GET /api/public, driven by product.config.ts. */
export interface PublicInfo {
  product: { slug: string; name: string };
  branding: { name: string; accent: string; logo?: string; tagline?: string };
  signup: "open" | "invite";
  marketing: { pitch: string; benefits: string[] } | null;
  pricing: {
    trialDays: number;
    plans: {
      key: string;
      name: string;
      interval: string;
      prices: { currency: string; amountMinor: number }[];
      limits: Record<string, number | null>;
    }[];
  } | null;
}

export const usePublicInfo = () =>
  useQuery({
    queryKey: ["public"],
    queryFn: () => api<PublicInfo>("/public"),
    staleTime: Number.POSITIVE_INFINITY,
  });

function slugify(name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "org";
  return `${base}-${Math.random().toString(36).slice(2, 7)}`;
}

export function PublicShell({ children }: { children: ReactNode }) {
  const info = usePublicInfo();
  const name = info.data?.branding.name ?? "";
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--fg)]">
      <header className="flex h-14 items-center gap-4 border-b border-[var(--line)] bg-[var(--panel)] px-6">
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <span className="h-6 w-6 rounded bg-[var(--accent)]" aria-hidden />
          {name}
        </Link>
        <span className="ml-auto flex items-center gap-2">
          <Link to="/sign-in" className="rounded-md px-3 py-1.5 text-sm hover:bg-[var(--hover)]">
            Sign in
          </Link>
          {info.data?.signup === "open" && (
            <Link to="/sign-up">
              <Button variant="primary" size="sm">
                Start free trial
              </Button>
            </Link>
          )}
        </span>
      </header>
      <main>{children}</main>
      <footer className="mx-auto flex max-w-5xl gap-4 px-6 py-10 text-xs text-[var(--muted)]">
        <span>
          © {new Date().getFullYear()} {name}
        </span>
        <Link to="/terms" className="hover:underline">
          Terms
        </Link>
        <Link to="/privacy" className="hover:underline">
          Privacy
        </Link>
      </footer>
    </div>
  );
}

/** Display only: integer minor units to a localised price, using the currency's own decimals. */
export function formatPrice(amountMinor: number, currency: string): string {
  const digits = minorDigits(currency);
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: amountMinor % 10 ** digits === 0 ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(moneyToDecimal({ amountMinor, currency }) as `${number}`);
}

export function HomePage() {
  const info = usePublicInfo();
  if (info.isLoading)
    return (
      <div className="p-10">
        <Spinner />
      </div>
    );
  if (!info.data) return null;
  const { branding, marketing, signup, pricing } = info.data;
  const plans = pricing?.plans ?? [];
  return (
    <div className="mx-auto max-w-5xl px-6 py-16">
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tight">{branding.name}</h1>
      <p className="mt-4 max-w-2xl text-lg text-[var(--muted)]">
        {marketing?.pitch ?? branding.tagline}
      </p>
      {marketing && (
        <ul className="mt-8 grid max-w-3xl gap-3" data-testid="benefits">
          {marketing.benefits.map((b) => (
            <li key={b} className="flex gap-3">
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                aria-hidden
              />
              <span>{b}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-10 flex gap-3">
        {signup === "open" ? (
          <Link to="/sign-up">
            <Button variant="primary">
              {pricing?.trialDays
                ? `Start ${pricing.trialDays}-day free trial`
                : "Start free trial"}
            </Button>
          </Link>
        ) : (
          <p className="text-sm text-[var(--muted)]">Access is by invitation.</p>
        )}
        <Link to="/sign-in">
          <Button>Sign in</Button>
        </Link>
      </div>
      {plans && plans.length > 0 && (
        <section className="mt-16" aria-label="Pricing">
          <h2 className="mb-4 text-xl font-semibold">Pricing</h2>
          <div className="grid grid-cols-3 gap-4" data-testid="pricing">
            {plans.map((p) => (
              <div
                key={p.key}
                className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5"
              >
                <p className="font-semibold">{p.name}</p>
                <p className="mt-2 text-2xl font-semibold">
                  {p.prices.map((pr) => formatPrice(pr.amountMinor, pr.currency)).join(" · ")}
                  <span className="text-sm font-normal text-[var(--muted)]">
                    {" "}
                    / {p.interval === "yearly" ? "year" : "month"}
                  </span>
                </p>
                <ul className="mt-3 text-sm text-[var(--muted)]">
                  {Object.entries(p.limits)
                    .flatMap(([k, v]) => (v == null ? [] : [[k, v] as const]))
                    .map(([k, v]) => (
                      <li key={k}>
                        {v.toLocaleString()}{" "}
                        {k
                          .replace(/PerPeriod$/, "")
                          .replace(/([A-Z])/g, " $1")
                          .toLowerCase()}
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto mt-16 w-[400px] rounded-lg border border-[var(--line)] bg-[var(--panel)] p-6">
      <h1 className="mb-4 text-lg font-semibold">{title}</h1>
      {children}
    </div>
  );
}

function Field({
  label,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <input
        className="h-9 rounded-md border border-[var(--line)] bg-[var(--bg)] px-3"
        {...props}
      />
    </label>
  );
}

function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next");
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export function SignInPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(
        "/auth/sign-in/email",
        postJson({ email: form.get("email"), password: form.get("password") }),
      );
      await qc.invalidateQueries({ queryKey: keys.app });
      await navigate({ to: nextPath() });
    } catch (err) {
      setError((err as Error).message || "Email or password is wrong.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Sign in">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        {error && <ErrorState title="Could not sign in" message={error} />}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <Link to="/forgot-password" className="text-xs text-[var(--muted)] hover:underline">
          Forgot your password?
        </Link>
      </form>
    </AuthCard>
  );
}

export function SignUpPage() {
  const info = usePublicInfo();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const invitation = new URLSearchParams(window.location.search).get("invitation");
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(
        "/auth/sign-up/email",
        postJson({
          name: form.get("name"),
          email: form.get("email"),
          password: form.get("password"),
        }),
      );
      if (invitation) {
        await api("/auth/organization/accept-invitation", postJson({ invitationId: invitation }));
      } else {
        const orgName = String(form.get("organization") ?? "");
        await api("/auth/organization/create", postJson({ name: orgName, slug: slugify(orgName) }));
      }
      await qc.invalidateQueries({ queryKey: keys.app });
      await navigate({ to: "/" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (info.data?.signup === "invite" && !invitation) {
    return (
      <AuthCard title="Sign-up is by invitation">
        <p className="text-sm text-[var(--muted)]">
          Ask your organisation's owner to invite you. The invitation email has a link to join.
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={invitation ? "Create your account to join" : "Start your free trial"}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Your name" name="name" autoComplete="name" required />
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password (10+ characters)"
          name="password"
          type="password"
          minLength={10}
          autoComplete="new-password"
          required
        />
        {!invitation && <Field label="Organisation name" name="organization" required />}
        {error && <ErrorState title="Could not sign up" message={error} />}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Creating…" : invitation ? "Create account and join" : "Create account"}
        </Button>
        <p className="text-xs text-[var(--muted)]">
          Already have an account?{" "}
          <Link to="/sign-in" className="underline">
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}

export function AcceptInvitationPage({
  invitationId,
  signedIn,
}: {
  invitationId: string;
  signedIn: boolean;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const accept = async () => {
    try {
      await api("/auth/organization/accept-invitation", postJson({ invitationId }));
      await qc.invalidateQueries({ queryKey: keys.app });
      await navigate({ to: "/" });
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <AuthCard title="Join your team">
      {signedIn ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">Accept the invitation to join the organisation.</p>
          {error && <ErrorState message={error} />}
          <Button variant="primary" onClick={() => void accept()}>
            Accept invitation
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p>Create an account (or sign in) to accept this invitation.</p>
          <Link to="/sign-up" search={{ invitation: invitationId } as never}>
            <Button variant="primary">Create account</Button>
          </Link>
          <Link
            to="/sign-in"
            search={{ next: `/accept-invitation/${invitationId}` } as never}
            className="underline"
          >
            I already have an account
          </Link>
        </div>
      )}
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await api(
      "/auth/request-password-reset",
      postJson({
        email: form.get("email"),
        redirectTo: `${window.location.origin}/reset-password`,
      }),
    ).catch(() => {});
    setSent(true);
  };
  return (
    <AuthCard title="Reset your password">
      {sent ? (
        <p className="text-sm">If an account exists for that email, a reset link is on its way.</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Email" name="email" type="email" required />
          <Button type="submit" variant="primary">
            Send reset link
          </Button>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api("/auth/reset-password", postJson({ newPassword: form.get("password"), token }));
      await navigate({ to: "/sign-in" });
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <AuthCard title="Choose a new password">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field
          label="New password (10+ characters)"
          name="password"
          type="password"
          minLength={10}
          required
        />
        {error && <ErrorState message={error} />}
        <Button type="submit" variant="primary">
          Save password
        </Button>
      </form>
    </AuthCard>
  );
}

export function LegalPage({ kind }: { kind: "terms" | "privacy" }) {
  const info = usePublicInfo();
  const name = info.data?.branding.name ?? "this product";
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="mb-4 text-2xl font-semibold">
        {kind === "terms" ? "Terms of service" : "Privacy notice"}
      </h1>
      <p className="text-sm text-[var(--muted)]">
        {kind === "terms"
          ? `The terms for ${name} will be published here.`
          : `How ${name} handles personal data will be published here.`}{" "}
        (Placeholder: replace before launch.)
      </p>
    </div>
  );
}
