import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Logo } from '@/components/logo';
import { supabase } from '@/lib/supabase';
import { SignIn } from '@/pages/sign-in';
import { Till } from '@/pages/till';

export function App(): React.JSX.Element {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    supabase.auth
      .getSession()
      .then(({ data: current }) => {
        // Only fill the first value: onAuthStateChange may have a newer session already.
        if (active) setSession((known) => (known === undefined ? current.session : known));
      })
      .catch(() => {
        if (active) setSession((known) => (known === undefined ? null : known));
      });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!supabase) {
    return (
      <main className="screen">
        <Logo height={44} />
        <section className="card screen-card">
          <header>
            <h1>Almost there</h1>
            <p className="muted">
              Supabase is not configured. Run <code>npx supabase start</code> and <code>npm run setup</code>, then restart{' '}
              <code>npm run dev</code>.
            </p>
          </header>
        </section>
      </main>
    );
  }
  if (session === undefined) {
    return (
      <main className="screen">
        <span className="spinner" role="status" aria-label="Loading" />
      </main>
    );
  }
  return session ? <Till email={session.user.email ?? 'staff'} /> : <SignIn />;
}
