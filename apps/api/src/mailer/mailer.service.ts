import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';

import { ENV, type Env } from '../config/env';

/** Every SMTP step has an explicit timeout (spec §15). */
export const SMTP_TIMEOUT_MS = 10_000;
/** `verify()` result is reused for this long by the health check (spec §17). */
export const VERIFY_CACHE_MS = 5 * 60_000;

export interface MailAttachment {
  filename: string;
  content: string;
  contentType: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  attachments?: MailAttachment[];
}

/** Outgoing email over generic SMTP (nodemailer). A no-op without `SMTP_HOST`. */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transport: Transporter | null;
  private readonly from: string;
  private verified: { ok: boolean; at: number } | null = null;

  constructor(@Inject(ENV) env: Env) {
    this.from = env.MAIL_FROM ?? '';
    this.transport = env.SMTP_HOST
      ? createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
          connectionTimeout: SMTP_TIMEOUT_MS,
          greetingTimeout: SMTP_TIMEOUT_MS,
          socketTimeout: SMTP_TIMEOUT_MS,
        })
      : null;
    if (!this.transport) this.logger.warn('SMTP_HOST is not set: emails will not be sent');
  }

  get isConfigured(): boolean {
    return this.transport !== null;
  }

  /**
   * Sends one message; throws on failure so the job is retried. Nodemailer resolves when SMTP
   * accepted only some of the recipients: that counts as a failure, without naming the address.
   */
  async send(message: MailMessage): Promise<void> {
    if (!this.transport) throw new Error('Mailer is not configured');
    const info = await this.transport.sendMail({ from: this.from, ...message });
    if (info.rejected?.length) throw new Error('SMTP refused a recipient');
  }

  /** SMTP reachable and accepting our credentials; cached for 5 minutes. */
  async isHealthy(now = Date.now()): Promise<boolean> {
    if (!this.transport) return false;
    if (this.verified && now - this.verified.at < VERIFY_CACHE_MS) return this.verified.ok;
    let ok = false;
    try {
      ok = await this.transport.verify();
    } catch (err) {
      this.logger.warn(`SMTP check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.verified = { ok, at: now };
    return ok;
  }
}
