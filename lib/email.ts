import { Resend } from 'resend';
import type { Attachment } from 'resend';

interface EmailOptions {
  from?: string;
  html?: string;
  attachments?: Attachment[];
  idempotencyKey?: string;
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  replyTo = process.env.ADMIN_BOOKING_EMAIL || 'contact@emeraldspotless.ie',
  options: EmailOptions = {}
) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.BOOKING_FROM_EMAIL;

  if (!apiKey || !from) {
    throw new Error('Email is not configured.');
  }

  const client = new Resend(apiKey);
  const { data, error } = await client.emails.send({
    from: options.from || from,
    to,
    subject,
    text,
    replyTo,
    ...(options.html === undefined ? {} : { html: options.html }),
    ...(options.attachments === undefined ? {} : { attachments: options.attachments }),
  }, options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined);

  if (error) {
    throw new Error(error.message);
  }
  if (!data?.id) {
    throw new Error('Email provider did not confirm the message was accepted.');
  }
  return data.id;
}
