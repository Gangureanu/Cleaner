'use client';

import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient, withSupabaseTimeout } from './supabase';

export function useAdminSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let version = 0;
    setAuthReady(false);
    setSessionError(null);

    const updateSession = (next: Session | null) => {
      if (!active) return;
      setSession((current) =>
        current?.user.id === next?.user.id && current?.access_token === next?.access_token
          ? current
          : next
      );
      setAuthReady(true);
      setSessionError(null);
    };

    try {
      const supabase = getSupabaseClient();
      const { data } = supabase.auth.onAuthStateChange((_event, next) => {
        version += 1;
        // Database reads run in the page's effect, after this callback returns.
        updateSession(next);
      });
      const initialVersion = version;
      void withSupabaseTimeout(
        () => supabase.auth.getSession(),
        'Checking your admin session timed out. Please retry or sign in again.'
      ).then(({ data: current, error }) => {
        if (error) throw error;
        if (active && version === initialVersion) updateSession(current.session);
      }).catch((error: unknown) => {
        if (!active || version !== initialVersion) return;
        console.error('Could not check the admin session:', error);
        setSessionError(error instanceof Error ? error.message : 'Could not check your admin session. Please retry.');
        setAuthReady(true);
      });

      return () => {
        active = false;
        data.subscription.unsubscribe();
      };
    } catch (error) {
      console.error('Admin session configuration error:', error);
      setSessionError('The admin dashboard is not configured.');
      setAuthReady(true);
      return () => { active = false; };
    }
  }, [attempt]);

  return { session, authReady, sessionError, sessionAttempt: attempt, retrySession: () => setAttempt((current) => current + 1) };
}
