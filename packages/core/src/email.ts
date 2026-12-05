/**
 * Email through the owner's EmailJS account, sent from the server only (the
 * keys never reach a browser). One general-purpose EmailJS template is used
 * for every message; its variables are listed in TEMPLATE_VARIABLES.
 *
 * Settings (Netlify environment): EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID,
 * EMAILJS_PUBLIC_KEY and EMAILJS_PRIVATE_KEY. Without all four, nothing is
 * sent and every feature carries on without email.
 *
 * What we send: short notices with a link back to the site (an invitation, a
 * support reply is waiting, a refund was made). Never relay content, never a
 * key or password. Nothing about a message is logged.
 */

export const EMAILJS_ENDPOINT = "https://api.emailjs.com/api/v1.0/email/send";

/** The variables the EmailJS template uses (set "To Email" to {{to_email}} and "Subject" to {{subject}}). */
export const TEMPLATE_VARIABLES = ["to_email", "subject", "heading", "message", "link", "link_text", "site_name"] as const;

export interface EmailMessage {
  subject: string;
  heading: string;
  message: string;
  link?: string;
  linkText?: string;
}

export interface Mailer {
  /** Resolves true when EmailJS accepted the message. Never throws. */
  send(to: string, msg: EmailMessage): Promise<boolean>;
}

export interface EmailJsConfig {
  serviceId: string;
  templateId: string;
  publicKey: string;
  privateKey: string;
}

export function loadEmailConfig(env: Record<string, string | undefined> = process.env): EmailJsConfig | null {
  const serviceId = env.EMAILJS_SERVICE_ID?.trim();
  const templateId = env.EMAILJS_TEMPLATE_ID?.trim();
  const publicKey = env.EMAILJS_PUBLIC_KEY?.trim();
  const privateKey = env.EMAILJS_PRIVATE_KEY?.trim();
  if (!serviceId || !templateId || !publicKey || !privateKey) return null;
  return { serviceId, templateId, publicKey, privateKey };
}

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

/** Plain text only, one line for subjects, and a sensible length. */
const clip = (s: string, max: number) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, max);

export function createEmailJsMailer(cfg: EmailJsConfig, opts: { fetch?: typeof fetch; siteName?: string; timeoutMs?: number } = {}): Mailer {
  const doFetch = opts.fetch ?? fetch;
  return {
    async send(to, msg) {
      if (!EMAIL.test(to) || to.length > 254) return false;
      try {
        const res = await doFetch(EMAILJS_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            service_id: cfg.serviceId,
            template_id: cfg.templateId,
            user_id: cfg.publicKey,
            accessToken: cfg.privateKey,
            template_params: {
              to_email: to,
              subject: clip(msg.subject.replace(/\s+/g, " "), 150),
              heading: clip(msg.heading, 150),
              message: clip(msg.message, 2000),
              link: msg.link ?? "",
              link_text: clip(msg.linkText ?? "Open Less Usage", 60),
              site_name: opts.siteName ?? "Less Usage",
            },
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
        return res.status === 200;
      } catch {
        return false;
      }
    },
  };
}

/** Sends to several people, one at a time (EmailJS allows about one message a second). */
export async function sendToMany(mailer: Mailer | null | undefined, to: string[], msg: EmailMessage): Promise<number> {
  if (!mailer) return 0;
  let sent = 0;
  for (const addr of [...new Set(to.map((t) => t.toLowerCase()))].slice(0, 10)) {
    if (await mailer.send(addr, msg)) sent++;
  }
  return sent;
}
