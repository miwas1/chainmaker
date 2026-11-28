import type { Email } from "postal-mime";
import { describe, expect, it } from "vitest";
import { dmarcPassed, htmlToText, safeFilename, senderAllowed } from "../src/email";

const withHeaders = (headers: [string, string][]) =>
  ({
    headers: headers.map(([key, value]) => ({ key, originalKey: key, value })),
  }) as unknown as Email;

describe("email intake helpers", () => {
  it("matches allowlist entries exactly or by whole domain", () => {
    expect(senderAllowed("Buyer@Customer.example", ["buyer@customer.example"])).toBe(true);
    expect(senderAllowed("anyone@customer.example", ["@customer.example"])).toBe(true);
    expect(senderAllowed("x@sub.customer.example", ["@customer.example"])).toBe(false);
    expect(senderAllowed("x@customer.example.evil", ["@customer.example"])).toBe(false);
    expect(senderAllowed("not-an-address", ["@customer.example"])).toBe(false);
  });

  it("trusts only the first Authentication-Results header, and only from Cloudflare", () => {
    expect(
      dmarcPassed(
        withHeaders([["authentication-results", "mx.cloudflare.net; dkim=pass; dmarc=pass"]]),
      ),
    ).toBe(true);
    expect(
      dmarcPassed(
        withHeaders([
          ["authentication-results", "mx.cloudflare.net; dmarc=fail"],
          ["authentication-results", "mx.cloudflare.net; dmarc=pass"],
        ]),
      ),
    ).toBe(false);
    expect(dmarcPassed(withHeaders([["authentication-results", "evil.example; dmarc=pass"]]))).toBe(
      false,
    );
    expect(dmarcPassed(withHeaders([]))).toBe(false);
  });

  it("turns HTML bodies into plain text and keeps filenames safe", () => {
    expect(htmlToText("<p>10 x <b>MCB</b></p><style>p{}</style><div>2 &amp; 3</div>")).toBe(
      "10 x MCB\n2 & 3",
    );
    expect(safeFilename("../../etc/passwd", "x")).toBe("passwd");
    expect(safeFilename("po\u0000.pdf", "x")).toBe("po.pdf");
    expect(safeFilename(null, "attachment-1.pdf")).toBe("attachment-1.pdf");
  });
});
