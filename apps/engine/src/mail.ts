import { createTransport } from "nodemailer";

/** An email the Engine sends. Only a newsletter has HTML; the rest carries what strangers typed. */
export interface Mail {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  replyTo?: string;
}

export type SendMail = (mail: Mail) => Promise<void>;

/**
 * Mail over SMTP, from `CMS_SMTP_URL` ("smtps://user:password@smtp.example.com:465") and
 * `CMS_MAIL_FROM`. Undefined without them: nothing else depends on mail.
 */
export function mailFromEnv(env: Record<string, string | undefined>): SendMail | undefined {
  const { CMS_SMTP_URL: url, CMS_MAIL_FROM: from } = env;
  if (!url) return undefined;
  if (!/^smtps?:\/\//i.test(url)) throw new Error("CMS_SMTP_URL starts with smtp:// or smtps://");
  if (!from) throw new Error("CMS_SMTP_URL is set, so CMS_MAIL_FROM has to say who mail is from");
  const transport = createTransport(url, { from, disableFileAccess: true, disableUrlAccess: true });
  return async (mail) => {
    await transport.sendMail(mail);
  };
}
