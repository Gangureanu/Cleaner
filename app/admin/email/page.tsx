'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient } from '../../../lib/supabase';
import {
  attachmentAccept,
  businessEmail,
  validateEmailAttachments,
} from '../../../lib/admin-email';

interface EmailResponse {
  accepted?: boolean;
  id?: string;
  error?: string;
}

export default function AdminEmailPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const busy = useRef(false);
  const requestId = useRef<string | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    let version = 0;
    const check = async (next: Session | null) => {
      const current = ++version;
      setReady(false);
      setIsAdmin(false);
      setSession(next);
      if (!next) {
        setReady(true);
        return;
      }
      try {
        const { data, error: membershipError } = await getSupabaseClient()
          .from('admin_users').select('user_id').eq('user_id', next.user.id).maybeSingle();
        if (membershipError) throw membershipError;
        if (active && current === version) setIsAdmin(Boolean(data));
      } catch (authError) {
        console.error('Email composer access check failed:', authError);
        if (active && current === version) setError('Could not check admin access. Please refresh or sign in again.');
      } finally {
        if (active && current === version) setReady(true);
      }
    };
    try {
      const supabase = getSupabaseClient();
      const { data } = supabase.auth.onAuthStateChange((_event, next) => {
        if (active) void check(next);
      });
      const initialVersion = version;
      void supabase.auth.getSession().then(({ data: current, error: sessionError }) => {
        if (sessionError) throw sessionError;
        if (active && version === initialVersion) void check(current.session);
      }).catch((authError: unknown) => {
        console.error('Email composer session check failed:', authError);
        if (active) {
          setError('Could not check your session. Please sign in again.');
          setReady(true);
        }
      });
      return () => {
        active = false;
        data.subscription.unsubscribe();
      };
    } catch (authError) {
      console.error('Email composer configuration error:', authError);
      setError('The admin dashboard is not configured.');
      setReady(true);
      return () => { active = false; };
    }
  }, []);

  const draftChanged = () => {
    requestId.current = null;
    setConfirming(false);
    setNotice(null);
    setError(null);
  };

  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const attachmentError = validateEmailAttachments(files);
    setError(attachmentError);
    if (!attachmentError) setConfirming(true);
  };

  const send = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const { data, error: sessionError } = await getSupabaseClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!data.session) throw new Error('Please sign in again before sending.');
      if (!requestId.current) requestId.current = crypto.randomUUID();
      const body = new FormData();
      body.set('to', to.trim());
      body.set('subject', subject.trim());
      body.set('message', message);
      body.set('requestId', requestId.current);
      files.forEach((file) => body.append('attachments', file));
      const response = await fetch('/api/admin/email', {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        body,
      });
      const result: EmailResponse = await response.json();
      if (!response.ok || !result.accepted || !result.id) {
        throw new Error(result.error || 'The email could not be confirmed as sent. Check Resend before changing your draft.');
      }
      setNotice(`Resend accepted your email to ${to.trim()}. This does not yet confirm inbox delivery. Message ID: ${result.id}`);
      setTo('');
      setSubject('');
      setMessage('');
      setFiles([]);
      if (upload.current) upload.current.value = '';
      requestId.current = null;
      setConfirming(false);
    } catch (sendError) {
      console.error('Business email submission failed:', sendError);
      setError(sendError instanceof Error ? sendError.message : 'Could not confirm sending. Your draft is unchanged.');
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  return (
    <main className="site adminSite">
      <section className="hero reveal">
        <p className="kicker">Emerald Spotless</p>
        <h1>Business Email</h1>
        <p className="summary">Send branded emails from {businessEmail}. Replies arrive through your existing email forwarding.</p>
        <Link href="/admin" className="adminSecondaryButton">Back to admin / sign in</Link>
      </section>
      {error && <p className="adminAlert" role="alert">{error}</p>}
      {notice && <p className="adminNotice" role="status">{notice}</p>}
      {!ready ? (
        <p className="adminStatus" role="status">Checking admin access...</p>
      ) : !session || !isAdmin ? (
        <section className="panelCard adminLogin">
          <h2>Admin access required</h2>
          <p>Sign in with an authorised admin account on the booking dashboard, then open Business Email.</p>
          <Link href="/admin" className="adminSecondaryButton">Go to admin sign in</Link>
        </section>
      ) : (
        <section className="panelCard adminSection">
          <h2>Compose email</h2>
          <p>Signed in as {session.user.email}. The logo and business signature are added automatically.</p>
          <form className="checkoutForm" onSubmit={prepare}>
            <fieldset className="emailFields" disabled={sending || confirming}>
              <div className="formField">
                <label htmlFor="emailTo">To</label>
                <input id="emailTo" type="email" required maxLength={254} value={to}
                  onChange={(event) => { draftChanged(); setTo(event.target.value); }} />
              </div>
              <div className="formField">
                <label htmlFor="emailSubject">Subject</label>
                <input id="emailSubject" required maxLength={200} value={subject}
                  onChange={(event) => { draftChanged(); setSubject(event.target.value); }} />
              </div>
              <div className="formField">
                <label htmlFor="emailMessage">Message</label>
                <textarea id="emailMessage" required maxLength={20000} rows={10} value={message}
                  onChange={(event) => { draftChanged(); setMessage(event.target.value); }} />
              </div>
              <div className="formField">
                <label htmlFor="emailAttachments">Attachments (optional)</label>
                <input ref={upload} id="emailAttachments" type="file" multiple accept={attachmentAccept}
                  aria-describedby="attachmentHelp"
                  onChange={(event) => {
                    draftChanged();
                    const selected = Array.from(event.target.files || []);
                    setFiles(selected);
                    setError(validateEmailAttachments(selected));
                  }} />
                <p id="attachmentHelp">Up to 3 PDF, Word, JPG or PNG files, totalling 3 MB. Files are sent through Resend, not saved on this website.</p>
                {files.length > 0 && <ul>{files.map((file, index) => <li key={`${file.name}-${index}`}>{file.name} ({Math.ceil(file.size / 1024)} KB)</li>)}</ul>}
              </div>
            </fieldset>
            {!confirming && <button type="submit" className="submitBtn">Review email</button>}
          </form>
          {confirming && (
            <div className="emailReview" aria-labelledby="emailReviewTitle">
              <h3 id="emailReviewTitle">Confirm email</h3>
              <p><strong>From:</strong> Emerald Spotless &lt;{businessEmail}&gt;</p>
              <p><strong>To:</strong> {to.trim()}</p>
              <p><strong>Subject:</strong> {subject.trim()}</p>
              <p className="emailMessagePreview">{message}</p>
              <img src="/logo.png" alt="Emerald Spotless" className="emailSignatureLogo" />
              <p><strong>Emerald Spotless Cleaning Company</strong><br />{businessEmail}<br />www.emeraldspotless.ie<br />+353 45 870 407 | +353 85 286 4466</p>
              <p>{files.length} attachment(s): {files.map((file) => file.name).join(', ') || 'None'}</p>
              <div className="adminToolbar">
                <button type="button" className="submitBtn" disabled={sending} onClick={() => void send()}>
                  {sending ? 'Sending...' : 'Confirm and send'}
                </button>
                <button type="button" className="adminSecondaryButton" disabled={sending} onClick={() => setConfirming(false)}>Edit draft</button>
              </div>
            </div>
          )}
          <p>For individual business correspondence only, not bulk mail. Resend limits also include the website&apos;s booking and contact emails.</p>
        </section>
      )}
    </main>
  );
}
