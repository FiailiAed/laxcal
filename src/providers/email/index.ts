// Copyright 1822 LACROSSE LLC
// PLAN 9.5 EmailProvider. WP8 adds the Resend implementation, the templates and email_log.
import type { EmailTemplate } from "../../domain/booking-states.ts";

export type EmailMessage = {
  to: string;
  replyTo?: string;
  subject: string;
  /** At most 20 kB. */
  html: string;
  text: string;
  /** `<bookingId>:send_email:<template>` (S2). */
  idempotencyKey: string;
};

export interface EmailProvider {
  send(message: EmailMessage): Promise<{ id: string }>;
}

export type { EmailTemplate };
