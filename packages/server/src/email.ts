import type { AnyPack } from "@kit/core";
import { detectDocType } from "@kit/pipeline";
import PostalMime, { type Email } from "postal-mime";
import { createOrgData, type OrgData, resolveIntakeAddress, systemAudit } from "./data";
import type { KitEnv } from "./env";
import { createLogger } from "./logger";
import { activeReferenceVersions, quotaStatus, type RunFile, startRun } from "./runs";

/** The parts of Cloudflare's ForwardableEmailMessage the handler uses. */
export interface InboundEmail {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream;
  readonly rawSize: number;
  setReject(reason: string): void;
}

export interface EmailIntakeOptions {
  /** Messages larger than this are rejected before parsing. Default 25 MiB (Email Routing's limit). */
  maxBytes?: number;
  /** Attachments beyond this many are skipped (and flagged on the run). Default 10. */
  maxAttachments?: number;
  /** Why the org may not start a run now (read-only plan, limit reached); null when it may. */
  blockedReason?: (env: KitEnv, data: OrgData) => Promise<string | null>;
}

/** "Name" <a@b.com> → a@b.com, lowercased; plus-tags on the local part are kept. */
function splitAddress(address: string): { local: string; domain: string } | null {
  const clean = address.trim().toLowerCase().replace(/^<|>$/g, "");
  const at = clean.lastIndexOf("@");
  if (at <= 0 || at === clean.length - 1) return null;
  return { local: clean.slice(0, at), domain: clean.slice(at + 1) };
}

/** Allowlist entries are exact addresses or "@domain" (that domain only, not subdomains). */
export function senderAllowed(sender: string, allowlist: string[]): boolean {
  const parts = splitAddress(sender);
  if (!parts) return false;
  const address = `${parts.local}@${parts.domain}`;
  return allowlist.some((raw) => {
    const entry = raw.trim().toLowerCase();
    if (!entry) return false;
    if (entry.startsWith("@")) return entry.slice(1) === parts.domain;
    return entry === address;
  });
}

/**
 * Cloudflare adds an Authentication-Results header from mx.cloudflare.net as the first one;
 * any others may be sender-supplied, so only the first counts.
 */
export function dmarcPassed(email: Email): boolean {
  const first = email.headers.find((h) => h.key === "authentication-results");
  if (!first) return false;
  const value = first.value.trim().toLowerCase();
  return value.startsWith("mx.cloudflare.net") && /\bdmarc=pass\b/.test(value);
}

/** Plain text from an HTML body: block elements become line breaks, tags are dropped. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A safe display filename: no path, no control characters, bounded length. */
export function safeFilename(name: string | null, fallback: string): string {
  const base = (name ?? "")
    .split(/[\\/]/)
    .pop()
    ?.replace(/\p{Cc}/gu, "")
    .trim();
  if (!base) return fallback;
  return base.length > 120 ? `${base.slice(0, 80)}…${base.slice(-30)}` : base;
}

/** The body document: the header lines a reviewer needs, then the text. Quotes resolve against it. */
export function bodyDocument(email: Email, sender: string): string {
  const from = email.from?.name ? `${email.from.name} <${sender}>` : sender;
  const to =
    email.to
      ?.map((a) => a.address)
      .filter(Boolean)
      .join(", ") ?? "";
  const body = email.text?.trim() || (email.html ? htmlToText(email.html) : "");
  return [
    `From: ${from}`,
    to ? `To: ${to}` : null,
    email.date ? `Date: ${email.date}` : null,
    `Subject: ${email.subject ?? ""}`,
    "",
    body,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

const EXT_FOR_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "text/csv": "csv",
  "text/plain": "txt",
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/**
 * The Worker's `email()` handler (docs/BUILD_SPEC.md, sections 3 and 12): resolve the org from
 * the recipient, require DMARC and an allowlisted sender, store the raw message and its
 * attachments, and start a run with channel "email". Everything else is rejected and audited.
 * Logs carry IDs and reasons only, never addresses or contents.
 */
export function createEmailHandler(pack: AnyPack, options: EmailIntakeOptions = {}) {
  const maxBytes = options.maxBytes ?? 25 * 1024 * 1024;
  const maxAttachments = options.maxAttachments ?? 10;
  const intake = pack.intake?.email;

  return async function email(message: InboundEmail, env: KitEnv): Promise<void> {
    const log = createLogger({ product: pack.id, channel: "email" });
    const recipient = splitAddress(message.to);
    let orgData: OrgData | null = null;

    const reject = async (
      reason: string,
      publicReason: string,
      detail: Record<string, unknown> = {},
    ) => {
      message.setReject(publicReason);
      const entry = {
        userId: null,
        action: "email.rejected",
        targetType: "email",
        detail: { reason, ...detail },
      };
      if (orgData) await orgData.audit.write(entry);
      else await systemAudit(env).write(entry);
      log.warn("email.rejected", { reason, orgId: orgData?.orgId ?? null });
    };

    try {
      const domainOk =
        recipient &&
        (!env.EMAIL_INTAKE_DOMAIN || recipient.domain === env.EMAIL_INTAKE_DOMAIN.toLowerCase());
      const orgId = domainOk && recipient ? await resolveIntakeAddress(env, recipient.local) : null;
      if (!orgId || !recipient)
        return await reject("unknown_address", "Unknown recipient.", {
          recipientDomain: recipient?.domain ?? null,
        });
      const data = createOrgData(env, orgId);
      orgData = data;
      if (!intake) return await reject("intake_disabled", "This address does not accept email.");
      if (message.rawSize > maxBytes)
        return await reject("too_large", "The message is too large.", { size: message.rawSize });

      const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
      const parsed = await PostalMime.parse(raw, { maxNestingDepth: 32, maxPartCount: 500 });
      const sender = (parsed.from?.address ?? message.from).trim().toLowerCase();
      const senderDomain = splitAddress(sender)?.domain ?? null;
      if (env.EMAIL_REQUIRE_DMARC !== "false" && !dmarcPassed(parsed))
        return await reject("dmarc_failed", "The sender could not be verified.", { senderDomain });
      const settings = await data.intake.get();
      if (!settings || !senderAllowed(sender, settings.allowlist))
        return await reject(
          "sender_not_allowed",
          "The sender is not allowed to send to this address.",
          {
            senderDomain,
          },
        );
      if (!(await data.limits.hit("upload", 60, 30)))
        return await reject("rate_limited", "Too many messages. Try again in a few minutes.", {
          senderDomain,
        });
      if (options.blockedReason && (await options.blockedReason(env, data)))
        return await reject("plan_required", "This account cannot accept new orders right now.", {
          senderDomain,
        });
      if ((await quotaStatus(data, await data.settings.get())).overLimit)
        return await reject("quota_exceeded", "This account's monthly allowance is used up.", {
          senderDomain,
        });
      const reference = await activeReferenceVersions(pack, data);
      if ("missing" in reference)
        return await reject(
          "reference_missing",
          "This account is not ready to receive orders yet.",
          {
            senderDomain,
          },
        );

      const runId = crypto.randomUUID();
      const rawKey = await data.files.put(`runs/${runId}/email/message.eml`, raw, "message/rfc822");
      const files: RunFile[] = [
        {
          kind: intake.body,
          filename: "email.txt",
          contentType: "text/plain; charset=utf-8",
          bytes: new TextEncoder().encode(bodyDocument(parsed, sender)),
        },
      ];
      const accept = pack.inputs[intake.attachments]?.accept ?? [];
      let skipped = 0;
      for (const [i, att] of parsed.attachments.entries()) {
        // Images embedded in the HTML body (signatures, logos) are not attachments.
        if (att.related || (att.contentId && att.disposition !== "attachment")) continue;
        const bytes =
          typeof att.content === "string"
            ? new TextEncoder().encode(att.content)
            : new Uint8Array(att.content);
        const filename = safeFilename(
          att.filename,
          `attachment-${i + 1}.${EXT_FOR_TYPE[att.mimeType] ?? "bin"}`,
        );
        const { type } = detectDocType(bytes, filename, att.mimeType);
        if (files.length > maxAttachments || type === "unknown" || !accept.includes(type)) {
          skipped++;
          continue;
        }
        files.push({ kind: intake.attachments, filename, contentType: att.mimeType, bytes });
      }
      const run = await startRun(pack, env, data, {
        runId,
        channel: "email",
        createdBy: "email",
        auditUserId: null,
        referenceVersions: reference.versions,
        files,
        intake: {
          from: sender,
          fromName: parsed.from?.name || null,
          to: `${recipient.local}@${recipient.domain}`,
          subject: parsed.subject ?? null,
          messageId: parsed.messageId ?? null,
          receivedAt: new Date().toISOString(),
          rawKey,
          skippedAttachments: skipped,
        },
      });
      log.info("email.accepted", { orgId, runId: run.id, documents: files.length, skipped });
    } catch (error) {
      log.error("email.failed", {
        orgId: orgData?.orgId ?? null,
        error: error instanceof Error ? error.name : "unknown",
      });
      await reject(
        "processing_failed",
        "The message could not be processed. Resend it or upload the files.",
      );
    }
  };
}
