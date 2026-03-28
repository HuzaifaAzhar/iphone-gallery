import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { LocalAlbum, Overlay, Settings } from '../shared/types';

export function readJson<T>(file: string, fallback: T): T {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e: any) {
    // Keep a damaged file instead of silently overwriting someone's albums with an empty one.
    if (e?.code !== 'ENOENT') try { fs.copyFileSync(file, `${file}.damaged-${Date.now()}`); } catch { /* nothing to keep */ }
    return fallback;
  }
}
export function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 1));
  fs.renameSync(file + '.tmp', file);
}

export const DEFAULTS: Settings = { theme: 'system', onlineMaps: false, newestFirst: true, tile: 156, squareTiles: true, library: null };
interface WindowState { x?: number; y?: number; width: number; height: number; maximized: boolean; }

export class SettingsStore {
  private data: { settings: Settings; window: WindowState };
  constructor(private file: string) {
    const raw = readJson<any>(file, {});
    this.data = { settings: { ...DEFAULTS, ...raw.settings }, window: { width: 1440, height: 900, maximized: false, ...raw.window } };
  }
  get settings() { return this.data.settings; }
  get window() { return this.data.window; }
  patch(p: Partial<Settings>) {
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (p[k] !== undefined) (this.data.settings as any)[k] = p[k];
    writeJson(this.file, this.data);
    return this.data.settings;
  }
  saveWindow(w: WindowState) { this.data.window = w; writeJson(this.file, this.data); }
}

interface OverlayFile extends Overlay { passcode: Digest | null; }

/**
 * Everything the person adds lives here, never in the backup. The desktop app and the web server can share
 * one file, so it is read again whenever it has changed on disk.
 */
export class OverlayStore {
  private data!: OverlayFile;
  private stamp = '';
  constructor(private file: string) { this.load(); }

  private load() { this.data = readJson<OverlayFile>(this.file, { favorites: {}, albums: [], people: {}, passcode: null }); this.stamp = this.mark(); }
  private mark() { try { const s = fs.statSync(this.file); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } }
  private fresh() { if (this.mark() !== this.stamp) this.load(); return this.data; }
  private save() { writeJson(this.file, this.data); this.stamp = this.mark(); return this.public; }

  get public(): Overlay { const { favorites, albums, people } = this.fresh(); return { favorites, albums, people }; }
  setFavorite(uuids: string[], on: boolean) { const d = this.fresh(); for (const u of uuids) d.favorites[u] = on; return this.save(); }
  saveAlbums(albums: LocalAlbum[]) {
    this.fresh().albums = albums.map((a) => ({ id: String(a.id), title: String(a.title).slice(0, 200), assets: [...new Set(a.assets.map(String))] }));
    return this.save();
  }
  renamePerson(uuid: string, name: string) {
    const clean = name.trim().slice(0, 100), d = this.fresh();
    if (clean) d.people[uuid] = clean; else delete d.people[uuid];
    return this.save();
  }

  get hasPasscode() { return !!this.fresh().passcode; }
  check(code: string | null) { const p = this.fresh().passcode; return !p || (!!code && matches(code, p)); }
  setPasscode(current: string | null, next: string | null) {
    if (!this.check(current)) return false;
    this.data.passcode = next ? digest(next) : null;
    this.save();
    return true;
  }
}

export interface Digest { salt: string; hash: string; }
export function digest(code: string): Digest { const salt = randomBytes(16); return { salt: salt.toString('hex'), hash: scryptSync(code, salt, 32).toString('hex') }; }
export function matches(code: string, d: Digest) { return timingSafeEqual(scryptSync(String(code), Buffer.from(d.salt, 'hex'), 32), Buffer.from(d.hash, 'hex')); }
