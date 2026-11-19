import type { AppState, GalleryApi, Progress, Settings } from '../../shared/types';

export class SignedOut extends Error {}
export async function post<T>(name: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gallery': '1' }, body: JSON.stringify(body), redirect: 'manual' });
  // The proxy in front answers with a redirect once its own session ends; a reload lets it show its login page.
  if (r.type === 'opaqueredirect' || !r.headers.get('content-type')?.includes('json')) { location.reload(); throw new Error('Signing in again'); }
  const data = await r.json();
  if (r.status === 401 && name !== 'login' && name !== 'setup') { onSignedOut(); throw new SignedOut('Signed out'); }
  if (!r.ok) throw new Error(data?.error ?? 'The gallery did not answer');
  return data as T;
}
let onSignedOut = () => {};
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };

const call = (name: string) => (...args: any[]) => post<any>(name, args);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Look and layout belong to the device, so a phone and a PC can differ.
const KEY = 'gallery-settings';
const local = (): Partial<Settings> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };

let listener: (p: Progress) => void = () => {};
type Status = Partial<Record<Progress['job'], Progress>> & { preparing: boolean };
/** Reports progress while a slow request is open. */
async function watched<T>(work: Promise<T>): Promise<T> {
  let on = true;
  work.finally(() => { on = false; }).catch(() => {});
  void (async () => { await sleep(700); while (on) { const s = await post<Status>('progress', []).catch(() => null); if (on && s?.load) listener(s.load); await sleep(900); } })();
  return work;
}

export function download(url: string) { const a = document.createElement('a'); a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove(); }

export const webApi: GalleryApi = {
  web: true,
  async state() { const s = await post<AppState>('state', []); return { ...s, settings: { ...s.settings, tile: innerWidth < 760 ? 118 : s.settings.tile, ...local() } }; },
  open: (_path, rescan) => watched(post('open', [!!rescan])),
  pick: async () => null,
  async setSettings(patch) { localStorage.setItem(KEY, JSON.stringify({ ...local(), ...patch })); return (await webApi.state()).settings; },
  search: call('search'), details: call('details'), duplicates: () => watched(post('duplicates', [])),
  unlockHidden: call('unlockHidden'), lockHidden: call('lockHidden'), setPasscode: call('setPasscode'),
  setFavorite: call('setFavorite'), saveAlbums: call('saveAlbums'), renamePerson: call('renamePerson'),
  async exportFiles(req) {
    const one = req.ids.length === 1 && !req.live;
    download(one ? `/_m/download/${req.ids[0]}?f=${req.format}` : `/_m/zip/${await post<string>('bundle', [req])}`);
    return { done: req.ids.length, failed: [], folder: null, cancelled: false };
  },
  cancel: call('cancel'),
  async reveal() {}, async openWith(id) { download(`/_m/download/${id}?f=current`); }, async openExport() {},
  async copy(id) {
    const png = fetch(`/_m/png/${id}`).then((r) => { if (!r.ok) throw new Error('This item can’t be copied as an image'); return r.blob(); });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  },
  drag() {},
  async prepare() {
    await post('prepare', []);
    for (;;) { await sleep(1200); const s = await post<Status>('progress', []); if (!s.preparing) return 0; if (s.prepare) listener(s.prepare); }
  },
  cacheSize: call('cacheSize'), clearCache: call('clearCache'),
  convert: call('convert'),
  async fullscreen(on) { try { if (on) await document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* iPhones don't allow it */ } },
  async titlebar() {},
  onProgress(fn) { listener = fn; return () => { listener = () => {}; }; },
};
