"use node";

import { v } from "convex/values";
import nodemailer, { type Transporter } from "nodemailer";
import { internalAction } from "../_generated/server";
import { readEnv } from "../lib/env";

/**
 * SMTP delivery (Node runtime — nodemailer needs raw sockets, which the default Convex runtime does
 * not provide). Called only through `sendEmail` in `providers.ts`; nothing else talks to SMTP.
 *
 * Configured with SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD. Port 465 is implicit TLS; anything
 * else starts plaintext and upgrades with STARTTLS, which we require rather than merely allow, so a
 * server that cannot upgrade fails instead of sending the mailbox password in the clear.
 */

/** cPanel shared hosting is slow to answer and slow to accept, but a stuck send must not pin an action. */
const TIMEOUT_MS = 20_000;

function transport(): Transporter {
  const host = readEnv("SMTP_HOST");
  const user = readEnv("SMTP_USER");
  const pass = readEnv("SMTP_PASSWORD");
  if (!host || !user || !pass) throw new Error("SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASSWORD).");
  const port = Number(readEnv("SMTP_PORT") ?? 465);
  const secure = port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
}

export const send = internalAction({
  args: { to: v.string(), subject: v.string(), text: v.string(), html: v.string(), replyTo: v.optional(v.string()) },
  handler: async (_ctx, args): Promise<{ ok: boolean; messageId?: string; error?: string }> => {
    try {
      const info = await transport().sendMail({
        from: readEnv("EMAIL_FROM") ?? readEnv("SMTP_USER"),
        to: args.to,
        subject: args.subject,
        text: args.text,
        html: args.html,
        replyTo: args.replyTo ?? readEnv("EMAIL_REPLY_TO"),
      });
      // A host can accept a message for some recipients and reject it for others.
      if (info.rejected?.length) return { ok: false, error: `Rejected by the mail server for ${info.rejected.length} recipient(s)` };
      return { ok: true, messageId: info.messageId };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
});
