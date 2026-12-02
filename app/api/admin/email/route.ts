import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireAdmin } from '../../../../lib/admin-auth';
import {
  brandedEmail,
  businessEmail,
  isAdminEmailDraft,
  validateEmailAttachments,
} from '../../../../lib/admin-email';
import { sendEmail } from '../../../../lib/email';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const access = await requireAdmin(request);
  if (access.response) return access.response;

  const contentType = request.headers.get('content-type');
  if (!contentType?.startsWith('multipart/form-data;')) {
    return Response.json({ error: 'Submit the email using the composer.' }, { status: 400 });
  }

  // Bound the body even when a caller streams it without a Content-Length header.
  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: 'An email is required.' }, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  let form: FormData;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4 * 1024 * 1024) {
        await reader.cancel();
        return Response.json({ error: 'The upload is too large. Attachments must total 3 MB or less.' }, { status: 413 });
      }
      chunks.push(value);
    }
    form = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': contentType },
    }).formData();
  } catch {
    return Response.json({ error: 'Could not read the email or attachments.' }, { status: 400 });
  }

  const draft = {
    to: form.get('to'),
    subject: form.get('subject'),
    message: form.get('message'),
    requestId: form.get('requestId'),
  };
  if (!isAdminEmailDraft(draft)) {
    return Response.json({ error: 'Enter one valid recipient, a subject (up to 200 characters), and a message (up to 20,000 characters).' }, { status: 400 });
  }
  const entries = form.getAll('attachments');
  if (entries.some((entry) => !(entry instanceof File))) {
    return Response.json({ error: 'Invalid attachments.' }, { status: 400 });
  }
  const files = entries.filter((entry): entry is File => entry instanceof File);
  const attachmentError = validateEmailAttachments(files);
  if (attachmentError) return Response.json({ error: attachmentError }, { status: 400 });

  try {
    const attachments = await Promise.all(files.map(async (file) => ({
      filename: file.name,
      content: Buffer.from(await file.arrayBuffer()),
    })));
    const logo = await readFile(join(process.cwd(), 'public', 'logo.png'));
    const content = brandedEmail(draft.message);
    const id = await sendEmail(draft.to, draft.subject, content.text, businessEmail, {
      from: `Emerald Spotless <${businessEmail}>`,
      html: content.html,
      attachments: [
        ...attachments,
        { filename: 'emerald-spotless-logo.png', content: logo, contentId: 'emerald-spotless-logo' },
      ],
      idempotencyKey: `admin-email/${access.userId}/${draft.requestId}`,
    });
    return Response.json({ accepted: true, id });
  } catch (error) {
    console.error('Admin email could not be sent:', error);
    return Response.json({
      error: 'The email could not be confirmed as sent. Your draft is unchanged. Retry the same draft to avoid duplicates, or check Resend before editing it.',
    }, { status: 503 });
  }
}
