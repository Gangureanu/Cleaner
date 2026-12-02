import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { withSupabaseTimeout } from './supabase.ts';
import {
  brandedEmail,
  isAdminEmailDraft,
  maxAttachmentBytes,
  validateEmailAttachments,
} from './admin-email.ts';

// Compile only the route and its extensionless auth import for Node's test runner.
function compiledModule(url, replacements) {
  let source = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`'${specifier}'`, `'${target}'`);
  }
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}
const authModule = compiledModule(new URL('./admin-auth.ts', import.meta.url), {
  './supabase-server': new URL('./supabase-server.ts', import.meta.url).href,
});
const { POST } = await import(compiledModule(
  new URL('../app/api/admin/email/route.ts', import.meta.url),
  {
    '../../../../lib/admin-auth': authModule,
    '../../../../lib/admin-email': new URL('./admin-email.ts', import.meta.url).href,
    '../../../../lib/email': new URL('./email.ts', import.meta.url).href,
  }
));

const draft = {
  to: 'recipient@example.com',
  subject: 'Your cleaning quote',
  message: 'Thank you for your enquiry.\nPlease see the attached document.',
  requestId: '4c2893ae-15c6-4d76-a43f-d2ab773a2f81',
};
const userId = '51e6e2f0-c7c8-47c0-8d97-037b8985d3ba';

test('a stalled admin read rejects after 15 seconds and aborts its request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const pending = withSupabaseTimeout((requestSignal) => {
    signal = requestSignal;
    return new Promise(() => {});
  }, 'Dashboard timed out');
  const rejected = assert.rejects(pending, /Dashboard timed out/);
  t.mock.timers.tick(15000);
  await rejected;
  assert.equal(signal.aborted, true);
});

test('successful admin reads preserve results and provider errors remain explicit', async () => {
  assert.deepEqual(await withSupabaseTimeout(async () => ({ admin: true }), 'Timeout'), { admin: true });
  await assert.rejects(withSupabaseTimeout(async () => { throw new Error('Access check failed'); }, 'Timeout'), /Access check failed/);
});

function formRequest(overrides = {}, files = [], authorization = 'Bearer test-token') {
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...draft, ...overrides })) form.set(key, value);
  files.forEach((file) => form.append('attachments', file));
  return new Request('http://localhost/api/admin/email', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
    body: form,
  });
}

function mockServices(t, { member = true, membershipFailure = false, invalidUser = false, rejected = false, noId = false } = {}) {
  t.mock.method(console, 'error', (label, error) => {
    t.diagnostic(`${label} ${error?.message || String(error)}`);
  });
  const keys = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'RESEND_API_KEY', 'BOOKING_FROM_EMAIL'];
  const previous = keys.map((key) => process.env[key]);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase-test.example.com';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'public-test-key';
  process.env.RESEND_API_KEY = 're_test_only';
  process.env.BOOKING_FROM_EMAIL = 'Bookings <bookings@example.com>';
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key];
    else process.env[key] = previous[index];
  }));
  const sent = [];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = String(input);
    if (url.includes('/auth/v1/user')) {
      return invalidUser
        ? Response.json({ message: 'Invalid session' }, { status: 401 })
        : Response.json({ id: userId });
    }
    if (url.includes('/rest/v1/admin_users')) {
      if (membershipFailure) return Response.json({ message: 'Database unavailable' }, { status: 503 });
      return Response.json(member ? [{ user_id: userId }] : []);
    }
    assert.equal(url, 'https://api.resend.com/emails');
    sent.push({ payload: JSON.parse(options.body), headers: new Headers(options.headers) });
    if (rejected) return Response.json({ name: 'validation_error', message: 'Provider rejected email' }, { status: 403 });
    return Response.json(noId ? {} : { id: 'accepted-test-id' });
  });
  return { sent, fetchMock };
}

test('validates one recipient and rejects header injection and empty/oversized drafts', () => {
  assert.equal(isAdminEmailDraft(draft), true);
  for (const invalid of [
    { to: 'one@example.com,two@example.com' },
    { to: 'one@example.com;two@example.com' },
    { to: 'one@example.com\nBcc: two@example.com' },
    { subject: 'Quote\r\nBcc: other@example.com' },
    { subject: ' ' },
    { subject: 's'.repeat(201) },
    { message: ' ' },
    { message: 'm'.repeat(20001) },
    { requestId: 'not-a-request-id' },
  ]) assert.equal(isAdminEmailDraft({ ...draft, ...invalid }), false);
});

test('enforces attachment count, exact aggregate byte limit and allowed filenames', () => {
  const atLimit = new File([new Uint8Array(maxAttachmentBytes)], 'quote.pdf');
  assert.equal(validateEmailAttachments([atLimit]), null);
  assert.match(validateEmailAttachments([atLimit, new File(['x'], 'small.docx')]), /3 MB/);
  assert.match(validateEmailAttachments(Array.from({ length: 4 }, () => new File(['x'], 'quote.pdf'))), /3 files/);
  for (const name of ['program.exe', 'quote.html', 'quote.pdf.exe', 'a\r\nb.pdf', '../quote.pdf']) {
    assert.ok(validateEmailAttachments([new File(['x'], name)]));
  }
  assert.ok(validateEmailAttachments([new File([], 'empty.docx')]));
  assert.equal(validateEmailAttachments([
    new File(['x'], 'quote.doc'), new File(['x'], 'photo.JPG'), new File(['x'], 'logo.png'),
  ]), null);
});

test('branding escapes untrusted HTML and includes readable plain-text contact details', () => {
  const content = brandedEmail('<script>alert("test")</script>\nSecond line & more');
  assert.ok(!content.html.includes('<script>'));
  assert.ok(content.html.includes('&lt;script&gt;'));
  assert.ok(content.html.includes('<br>Second line &amp; more'));
  assert.ok(content.html.includes('cid:emerald-spotless-logo'));
  assert.ok(content.text.includes('info@emeraldspotless.ie'));
});

test('blocks unauthenticated and malformed bearer requests before any external calls', async (t) => {
  const { fetchMock } = mockServices(t);
  for (const token of ['', 'test-token', 'Bearer ', 'Bearer first second']) {
    assert.equal((await POST(formRequest({}, [], token))).status, 401);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('rejects invalid users, non-admins and failed membership checks without sending', async (t) => {
  for (const [options, status] of [
    [{ invalidUser: true }, 401],
    [{ member: false }, 403],
    [{ membershipFailure: true }, 503],
  ]) {
    await t.test(JSON.stringify(options), async (subtest) => {
      const { sent } = mockServices(subtest, options);
      assert.equal((await POST(formRequest())).status, status);
      assert.equal(sent.length, 0);
    });
  }
});

test('validates malformed bodies, draft fields and attachments on the server', async (t) => {
  const { sent } = mockServices(t);
  assert.equal((await POST(new Request('http://localhost/api/admin/email', {
    method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    body: '{}',
  }))).status, 400);
  assert.equal((await POST(new Request('http://localhost/api/admin/email', {
    method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'multipart/form-data; boundary=test' },
    body: 'malformed',
  }))).status, 400);
  assert.equal((await POST(formRequest({ subject: 'Quote\nBcc: other@example.com' }))).status, 400);
  assert.equal((await POST(formRequest({}, [new File(['x'], 'bad.exe')]))).status, 400);
  assert.equal((await POST(formRequest({}, [
    new File([new Uint8Array(maxAttachmentBytes + 1)], 'large.pdf'),
  ]))).status, 400);
  assert.equal((await POST(new Request('http://localhost/api/admin/email', {
    method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'multipart/form-data; boundary=test' },
    body: new Uint8Array(4 * 1024 * 1024 + 1),
  }))).status, 413);
  assert.equal(sent.length, 0);
});

test('sends the fixed info sender, embedded logo, attachment bytes and scoped retry key', async (t) => {
  const { sent } = mockServices(t);
  const file = new File(['document bytes'], 'quote.docx');
  const response = await POST(formRequest({ from: 'attacker@example.com', replyTo: 'attacker@example.com' }, [file]));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { accepted: true, id: 'accepted-test-id' });
  const { payload, headers } = sent[0];
  assert.equal(payload.from, 'Emerald Spotless <info@emeraldspotless.ie>');
  assert.equal(payload.reply_to, 'info@emeraldspotless.ie');
  assert.equal(payload.to, draft.to);
  assert.equal(payload.subject, draft.subject);
  assert.ok(payload.html.includes('cid:emerald-spotless-logo'));
  assert.equal(payload.attachments[0].filename, 'quote.docx');
  assert.equal(Buffer.from(payload.attachments[0].content, 'base64').toString(), 'document bytes');
  assert.equal(payload.attachments[1].content_id, 'emerald-spotless-logo');
  assert.ok(Buffer.from(payload.attachments[1].content, 'base64').equals(readFileSync(new URL('../public/logo.png', import.meta.url))));
  assert.equal(headers.get('Idempotency-Key'), `admin-email/${userId}/${draft.requestId}`);
  await POST(formRequest({}, [file]));
  assert.equal(sent[1].headers.get('Idempotency-Key'), headers.get('Idempotency-Key'));
});

test('does not claim acceptance after provider rejection or a missing message ID', async (t) => {
  for (const options of [{ rejected: true }, { noId: true }]) {
    await t.test(JSON.stringify(options), async (subtest) => {
      mockServices(subtest, options);
      const response = await POST(formRequest());
      assert.equal(response.status, 503);
      const result = await response.json();
      assert.equal(result.accepted, undefined);
      assert.ok(result.error);
    });
  }
});
