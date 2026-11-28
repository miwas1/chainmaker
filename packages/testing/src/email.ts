/**
 * Builds raw RFC 5322 messages and inbound-email objects for tests of a product's `email()`
 * handler (Cloudflare's test APIs have no email helper).
 * @provisional
 */

export interface TestAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

function base64Lines(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return (btoa(binary).match(/.{1,76}/g) ?? []).join("\r\n");
}

/** A multipart/mixed message with a plain-text body and attachments. */
export function buildRawEmail(args: {
  from: string;
  to: string;
  subject: string;
  text: string;
  date?: string;
  messageId?: string;
  headers?: Record<string, string>;
  attachments?: TestAttachment[];
}): string {
  const boundary = "kit-test-boundary";
  const head = [
    ...Object.entries(args.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    `From: ${args.from}`,
    `To: ${args.to}`,
    `Date: ${args.date ?? "Mon, 30 Nov 2026 09:12:00 +0000"}`,
    `Subject: ${args.subject}`,
    `Message-ID: ${args.messageId ?? `<${crypto.randomUUID()}@test.example>`}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts = [
    [
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      args.text,
    ].join("\r\n"),
    ...(args.attachments ?? []).map((a) =>
      [
        `Content-Type: ${a.contentType}; name="${a.filename}"`,
        `Content-Disposition: attachment; filename="${a.filename}"`,
        "Content-Transfer-Encoding: base64",
        "",
        base64Lines(a.bytes),
      ].join("\r\n"),
    ),
  ];
  return [...head, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`, ""].join(
    "\r\n",
  );
}

/** An object shaped like Cloudflare's ForwardableEmailMessage, recording any rejection. */
export function inboundEmail(raw: string, envelope: { from: string; to: string }) {
  const bytes = new TextEncoder().encode(raw);
  const message = {
    from: envelope.from,
    to: envelope.to,
    rawSize: bytes.byteLength,
    raw: new Response(bytes).body as ReadableStream,
    rejected: null as string | null,
    setReject(reason: string) {
      message.rejected = reason;
    },
  };
  return message;
}
