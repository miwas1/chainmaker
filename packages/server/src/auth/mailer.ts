/** Outbound mail behind an interface so the sender can be swapped (section 3). */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Cloudflare Email Service through a `send_email` binding, from the product's own domain. */
export function cloudflareMailer(binding: SendEmail, from: string, fromName?: string): Mailer {
  return {
    async send(message) {
      await binding.send({
        from: fromName ? { email: from, name: fromName } : from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
    },
  };
}

/** Development sender: prints messages to the console (local development only). */
export function consoleMailer(): Mailer {
  return {
    async send(message) {
      console.log(`\n--- mail to ${message.to}: ${message.subject}\n${message.text}\n---\n`);
    },
  };
}

/** Test sender: keeps messages in memory. */
export function memoryMailer(): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
    },
  };
}
