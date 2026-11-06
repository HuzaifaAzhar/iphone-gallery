import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Viewer } from '../main/core';
import { digest, matches, readJson, writeJson, type Digest } from '../main/store';

interface AuthFile { password: Digest | null; sessions: { hash: string; expires: number }[]; }
export interface Session extends Viewer { hash: string; }

const DAYS = 60;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** The gallery's own lock, independent of whatever sits in front of it. */
export class Auth {
  private data: AuthFile;
  private live = new Map<string, Session>();
  private failures = 0;
  private lockedUntil = 0;
  private codeFile: string;

  constructor(private dir: string) {
    this.data = readJson<AuthFile>(path.join(dir, 'auth.json'), { password: null, sessions: [] });
    this.codeFile = path.join(dir, 'setup-code.txt');
    // Until a password exists, only someone who can read this folder on the PC may choose one.
    if (!this.data.password && !fs.existsSync(this.codeFile)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.codeFile, `${Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}\n`, { mode: 0o600 });
    }
  }
  private save() { writeJson(path.join(this.dir, 'auth.json'), this.data); }
  get needsSetup() { return !this.data.password; }

  /** All visitors look alike behind the proxy, so attempts are limited for everyone together. */
  private attempt(ok: () => boolean): boolean {
    const wait = this.lockedUntil - Date.now();
    if (wait > 0) throw Object.assign(new Error(`Too many attempts. Try again in ${Math.ceil(wait / 1000)} seconds.`), { status: 429 });
    if (ok()) { this.failures = 0; return true; }
    if (++this.failures >= 5) this.lockedUntil = Date.now() + Math.min(900, 15 * 2 ** (this.failures - 5)) * 1000;
    return false;
  }

  setup(code: string, password: string): string {
    if (this.data.password) throw Object.assign(new Error('A password is already set'), { status: 409 });
    const real = Buffer.from(hash(fs.readFileSync(this.codeFile, 'utf8').trim()));
    if (!this.attempt(() => timingSafeEqual(real, Buffer.from(hash(String(code).trim().toUpperCase()))))) throw Object.assign(new Error('That setup code is not right.'), { status: 401 });
    if (String(password).length < 8) throw Object.assign(new Error('Use at least 8 characters.'), { status: 400 });
    this.data.password = digest(String(password));
    fs.rmSync(this.codeFile, { force: true });
    return this.issue();
  }
  login(password: string): string {
    if (!this.data.password || !this.attempt(() => matches(String(password).slice(0, 500), this.data.password!))) throw Object.assign(new Error('That password is not right.'), { status: 401 });
    return this.issue();
  }
  private issue(): string {
    const token = randomBytes(32).toString('base64url');
    this.data.sessions = [...this.data.sessions.filter((s) => s.expires > Date.now()), { hash: hash(token), expires: Date.now() + DAYS * 864e5 }].slice(-20);
    this.save();
    return token;
  }
  session(cookie: string | undefined): Session | null {
    const token = /(?:^|;\s*)gallery=([\w-]{40,60})/.exec(cookie ?? '')?.[1];
    if (!token) return null;
    const h = hash(token);
    if (!this.data.sessions.some((s) => s.hash === h && s.expires > Date.now())) { this.live.delete(h); return null; }
    let s = this.live.get(h);
    if (!s) this.live.set(h, (s = { hash: h, hidden: false }));
    return s;
  }
  logout(s: Session) { this.live.delete(s.hash); this.data.sessions = this.data.sessions.filter((x) => x.hash !== s.hash); this.save(); }
  static cookie(token: string | null) { return `gallery=${token ?? ''}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${token ? DAYS * 86400 : 0}`; }
}
