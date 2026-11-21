import { useState } from 'react';
import { message } from '../lib/format';
import { signIn } from '../lib/store';

export function SignIn({ mode }: { mode: 'login' | 'setup' }) {
  const [code, setCode] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const setup = mode === 'setup';
  return (
    <div className="splash">
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setError('');
        try { await signIn(mode, setup ? { code, password } : { password }); } catch (x) { setError(message(x)); setPassword(setup ? password : ''); }
        setBusy(false);
      }}>
        <img src="./icon-192.png" width="72" height="72" alt="" />
        <h1>{setup ? 'Set up your gallery' : 'iPhone Gallery'}</h1>
        {setup && <p>Enter the code from <b>setup-code.txt</b> on your PC, then choose a password for this gallery.</p>}
        {setup && <input className="field" type="text" autoComplete="off" autoCapitalize="characters" value={code} placeholder="Setup code" aria-label="Setup code" onChange={(e) => setCode(e.target.value)} />}
        <input type="text" name="username" autoComplete="username" value="gallery" readOnly hidden />
        <input className="field" type="password" autoComplete={setup ? 'new-password' : 'current-password'} value={password} placeholder={setup ? 'New password' : 'Password'} aria-label={setup ? 'New password' : 'Password'} onChange={(e) => setPassword(e.target.value)} />
        {setup && <small>At least 8 characters</small>}
        {error && <p className="bad" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !password || (setup && (!code || password.length < 8))}>{setup ? 'Set password' : 'Sign in'}</button>
      </form>
    </div>
  );
}
