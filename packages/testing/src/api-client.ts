/**
 * A small client for driving a product's API in tests, inside the Workers runtime or anywhere
 * with a fetch-like function.
 * @provisional
 */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface TestSession {
  cookie: string;
  orgId: string;
}

export function bytesFromDataUrl(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(",") + 1);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export function createTestClient(fetcher: Fetcher, options: { origin: string }) {
  const call = (path: string, init: RequestInit & { session?: TestSession | string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", options.origin);
    const cookie = typeof init.session === "string" ? init.session : init.session?.cookie;
    if (cookie) headers.set("cookie", cookie);
    return fetcher(`${options.origin}/api${path}`, { ...init, headers });
  };
  const json = (body: unknown, method = "POST"): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const cookieFrom = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  return {
    call,
    json,
    /** Multipart upload: field name → files. */
    upload(
      path: string,
      fields: Record<string, { name: string; bytes: Uint8Array | string; type?: string }[]>,
      session?: TestSession | string,
    ) {
      const form = new FormData();
      for (const [field, files] of Object.entries(fields))
        for (const f of files)
          form.append(field, new File([f.bytes as never], f.name, { type: f.type ?? "" }));
      return call(path, { method: "POST", body: form, session });
    },
    async waitForRun<T extends { run: { status: string } }>(
      id: string,
      session?: TestSession | string,
    ): Promise<T> {
      for (let i = 0; i < 300; i++) {
        const body = (await (await call(`/runs/${id}`, { session })).json()) as T;
        if (!["received", "processing"].includes(body.run.status)) return body;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error("run did not finish");
    },
    async signUpWithOrg(
      email: string,
      orgName: string,
      password = "correct horse battery 9",
    ): Promise<TestSession> {
      const res = await call("/auth/sign-up/email", json({ email, password, name: orgName }));
      if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
      const cookie = cookieFrom(res);
      const org = await call("/auth/organization/create", {
        ...json({ name: orgName, slug: orgName.toLowerCase().replace(/\W+/g, "-") }),
        session: cookie,
      });
      if (org.status !== 200) throw new Error(`org create failed: ${org.status}`);
      return { cookie, orgId: ((await org.json()) as { id: string }).id };
    },
    cookieFrom,
  };
}
