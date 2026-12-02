export const businessEmail = 'info@emeraldspotless.ie';
export const attachmentAccept = '.pdf,.doc,.docx,.jpg,.jpeg,.png';
export const maxAttachmentBytes = 3 * 1024 * 1024;
export const maxAttachments = 3;

export interface AdminEmailDraft {
  to: string;
  subject: string;
  message: string;
  requestId: string;
}

export function isAdminEmailDraft(value: unknown): value is AdminEmailDraft {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.to === 'string' &&
    draft.to.length <= 254 &&
    /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(draft.to) &&
    typeof draft.subject === 'string' &&
    draft.subject.trim().length > 0 &&
    draft.subject.length <= 200 &&
    !/[\r\n\u0000]/.test(draft.subject) &&
    typeof draft.message === 'string' &&
    draft.message.trim().length > 0 &&
    draft.message.length <= 20000 &&
    typeof draft.requestId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.requestId)
  );
}

export function validateEmailAttachments(files: readonly File[]): string | null {
  if (files.length > maxAttachments) return 'Attach no more than 3 files.';
  if (files.reduce((size, file) => size + file.size, 0) > maxAttachmentBytes) {
    return 'Attachments must total 3 MB or less.';
  }
  for (const file of files) {
    if (
      !/\.(pdf|doc|docx|jpe?g|png)$/i.test(file.name) ||
      /[\r\n\u0000\\/:]/.test(file.name) ||
      file.name.length > 120
    ) {
      return 'Use PDF, Word, JPG or PNG files with short, simple filenames.';
    }
    if (file.size === 0) return 'Empty files cannot be attached.';
  }
  return null;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

export function brandedEmail(message: string) {
  const signature = `Emerald Spotless Cleaning Company\n${businessEmail}\nhttps://www.emeraldspotless.ie\n+353 45 870 407 | +353 85 286 4466`;
  return {
    text: `${message}\n\n${signature}`,
    html: `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#183b31;line-height:1.6">
<div style="max-width:600px;margin:auto;padding:24px;text-align:center">
<div style="color:#222">${escapeHtml(message).replace(/\r\n|\r|\n/g, '<br>')}</div>
<div style="border-top:2px solid #147d57;margin-top:28px;padding-top:20px">
<img src="cid:emerald-spotless-logo" alt="Emerald Spotless" width="200" style="display:inline-block;max-width:100%;height:auto;margin-bottom:12px"><br>
<strong>Emerald Spotless Cleaning Company</strong><br>
<a href="mailto:${businessEmail}" style="color:#147d57">${businessEmail}</a><br>
<a href="https://www.emeraldspotless.ie" style="color:#147d57">www.emeraldspotless.ie</a><br>
+353 45 870 407 | +353 85 286 4466
</div></div></body></html>`,
  };
}
