import { useState, type FormEvent } from 'react';
import { Logo } from '@/components/logo';
import { DOCS_URL } from '@/lib/status';
import { db } from '@/lib/supabase';

/** Staff sign in with the user `npm run setup` created. Sign-up is off. */
export function SignIn(): React.JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { error: signInError } = await db().auth.signInWithPassword({ email, password });
      if (signInError) setError(signInError.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reach Supabase.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen">
      <Logo height={44} />
      <form className="card screen-card" onSubmit={submit}>
        <header>
          <h1>Sign in to the till</h1>
          <p className="muted">
            Use the staff user from <code>npm run setup</code>. Its password is in <code>.env</code>.
          </p>
        </header>
        <label className="field">
          Email
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="caption">
        Payments run on PayMe&apos;s virtual terminal. <a href={DOCS_URL} target="_blank" rel="noreferrer">Read the PayMe docs</a>
      </p>
    </main>
  );
}
