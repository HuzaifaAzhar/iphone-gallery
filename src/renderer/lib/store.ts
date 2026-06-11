import { create } from 'zustand';
import type { Asset, GalleryApi, Manifest, MediaType, Overlay, Progress, SearchHit, Settings } from '../../shared/types';
import { count, message } from './format';
import { post, SignedOut, webApi, whenSignedOut } from './webapi';

declare global { interface Window { gallery?: GalleryApi } }
/** The desktop shell provides `window.gallery`; in a browser the same calls go to the server. */
export const api: GalleryApi = window.gallery ?? webApi;

export type LibraryMode = 'years' | 'months' | 'days' | 'all';
export type Route =
  | { v: 'library' } | { v: 'memories' } | { v: 'people' } | { v: 'map' } | { v: 'albums' } | { v: 'search' } | { v: 'duplicates' } | { v: 'hidden' } | { v: 'today' }
  | { v: 'favorites' } | { v: 'recent' } | { v: 'trash' }
  | { v: 'type'; id: MediaType } | { v: 'edited' } | { v: 'app'; id: string } | { v: 'album'; id: number } | { v: 'mine'; id: string } | { v: 'person'; id: number }
  | { v: 'memory'; id: number } | { v: 'place'; id: string; city: boolean };
export const routeKey = (r: Route) => JSON.stringify(r);

export interface Filters { kind: 'all' | 'photos' | 'videos'; source: 'all' | 'camera' | 'apps'; favorites: boolean; edited: boolean; screenshots: boolean; }
export const NO_FILTERS: Filters = { kind: 'all', source: 'all', favorites: false, edited: false, screenshots: true };
export interface Toast { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void }; }
export interface Menu { x: number; y: number; ids: number[]; }
export type Dialog = { d: 'settings' } | { d: 'export'; ids: number[] } | { d: 'album'; ids: number[] } | { d: 'shortcuts' } | { d: 'rename'; person: number } | { d: 'renameAlbum'; id: string };

interface State {
  phase: 'loading' | 'welcome' | 'ready' | 'login' | 'setup';
  error: string | null;
  manifest: Manifest | null;
  byId: Map<number, Asset>;
  hidden: Asset[] | null;
  hasPasscode: boolean;
  settings: Settings;
  overlay: Overlay;
  route: Route;
  back: Route[];
  mode: LibraryMode;
  filters: Filters;
  search: { text: string; chips: SearchHit[] };
  selected: Set<number>;
  viewer: { ids: number[]; at: number } | null;
  slideshow: { ids: number[]; at: number; title: string } | null;
  menu: Menu | null;
  dialog: Dialog | null;
  toasts: Toast[];
  progress: Partial<Record<Progress['job'], Progress>>;
  blur: boolean;
  jump: { month: string } | null;
  /** The collections sheet on narrow screens. */
  sheet: boolean;
}

export const useStore = create<State>(() => ({
  phase: 'loading', error: null, manifest: null, byId: new Map(), hidden: null, hasPasscode: false,
  settings: { theme: 'system', onlineMaps: false, newestFirst: true, tile: 156, squareTiles: true, library: null },
  overlay: { favorites: {}, albums: [], people: {} },
  route: { v: 'library' }, back: [], mode: 'all', filters: NO_FILTERS, search: { text: '', chips: [] },
  selected: new Set(), viewer: null, slideshow: null, menu: null, dialog: null, toasts: [], progress: {}, blur: false, jump: null, sheet: false,
}));
const set = useStore.setState, get = useStore.getState;

// ---- library

async function adopt(load: () => Promise<Manifest | null>) {
  set({ phase: 'loading', error: null });
  try {
    const manifest = await load();
    if (!manifest) return set({ phase: get().manifest ? 'ready' : 'welcome' });
    const s = await api.state();
    set({
      ...s, manifest, byId: new Map(manifest.assets.map((a) => [a.id, a])), hidden: null, phase: 'ready', route: { v: 'library' }, back: [],
      selected: new Set(), viewer: null, search: { text: '', chips: [] }, filters: NO_FILTERS,
    });
  } catch (e) { if (e instanceof SignedOut) return; set({ phase: get().manifest ? 'ready' : 'welcome', error: message(e) }); if (get().manifest) toast(message(e), { bad: true }); }
}
export async function start() {
  if (api.web) {
    whenSignedOut(() => set({ phase: 'login', manifest: null, byId: new Map(), hidden: null, viewer: null, slideshow: null }));
    try {
      const { needs } = await post<{ needs: 'login' | 'setup' | null }>('hello', null);
      if (needs) return set({ phase: needs });
    } catch (e) { return set({ phase: 'welcome', error: message(e) }); }
  }
  const s = await api.state();
  set(s);
  api.onProgress((p) => set((o) => ({ progress: { ...o.progress, [p.job]: p.job !== 'load' && p.done >= p.total ? undefined : p } })));
  await adopt(() => api.open());
}
export async function signIn(name: 'login' | 'setup', body: Record<string, string>) { await post(name, body); await start(); }
export async function signOut() { await post('logout', null); location.reload(); }
/** Picks up favorites, albums and names changed on another device. */
export async function refresh() {
  if (get().phase !== 'ready') return;
  const s = await api.state().catch(() => null);
  if (s && JSON.stringify(s.overlay) !== JSON.stringify(get().overlay)) set({ overlay: s.overlay });
  if (s) set({ hasPasscode: s.hasPasscode });
}
export const pickLibrary = () => adopt(() => api.pick());
export const rescan = () => adopt(() => api.open(get().manifest?.root, true));

// ---- navigation

export function go(route: Route) {
  const s = get();
  if (routeKey(route) === routeKey(s.route)) return set({ sheet: false });
  set({ route, back: [...s.back, s.route].slice(-40), selected: new Set(), menu: null, sheet: false });
  if (s.route.v === 'hidden') void relock();
}
export function goBack() {
  const { back, route } = get();
  if (!back.length) return;
  set({ route: back[back.length - 1], back: back.slice(0, -1), selected: new Set() });
  if (route.v === 'hidden') void relock();
}
async function relock() { set({ hidden: null }); await api.lockHidden(); }
export async function unlock(code: string | null) {
  const list = await api.unlockHidden(code);
  if (!list) return false;
  const byId = new Map(get().byId);
  for (const a of list) byId.set(a.id, a);
  set({ hidden: list, byId });
  return true;
}

// ---- changes kept in the app, never in the backup

export const patchSettings = async (p: Partial<Settings>) => { set({ settings: { ...get().settings, ...p } }); set({ settings: await api.setSettings(p) }); };
export const isFav = (o: Overlay, a: Asset) => o.favorites[a.uuid] ?? a.fav;
const uuids = (ids: number[]) => ids.map((id) => get().byId.get(id)?.uuid).filter((u): u is string => !!u);

export async function favorite(ids: number[], on?: boolean) {
  const { byId, overlay } = get();
  const next = on ?? !ids.every((id) => isFav(overlay, byId.get(id)!));
  try { set({ overlay: await api.setFavorite(uuids(ids), next) }); } catch (e) { toast(message(e), { bad: true }); }
}
export async function addToAlbum(ids: number[], album: string | { title: string }) {
  const { overlay } = get();
  const add = uuids(ids);
  let albums = overlay.albums, title: string;
  if (typeof album === 'string') {
    title = albums.find((a) => a.id === album)!.title;
    albums = albums.map((a) => (a.id === album ? { ...a, assets: [...new Set([...a.assets, ...add])] } : a));
  } else {
    title = album.title;
    albums = [...albums, { id: crypto.randomUUID(), title, assets: add }];
  }
  await saveAlbums(albums);
  toast(ids.length ? `Added ${count(ids.length, 'item')} to ${title}` : `Created ${title}`);
}
export async function saveAlbums(albums: Overlay['albums']) {
  try { set({ overlay: await api.saveAlbums(albums) }); } catch (e) { toast(message(e), { bad: true }); }
}
export async function removeFromAlbum(id: string, ids: number[]) {
  const drop = new Set(uuids(ids)), before = get().overlay.albums;
  await saveAlbums(before.map((a) => (a.id === id ? { ...a, assets: a.assets.filter((u) => !drop.has(u)) } : a)));
  set({ selected: new Set() });
  toast(`Removed ${count(ids.length, 'item')}`, { action: { label: 'Undo', run: () => void saveAlbums(before) } });
}
export async function deleteAlbum(id: string) {
  const before = get().overlay.albums, gone = before.find((a) => a.id === id);
  await saveAlbums(before.filter((a) => a.id !== id));
  set({ route: { v: 'albums' } });
  toast(`Deleted ${gone?.title}`, { action: { label: 'Undo', run: () => void saveAlbums(before) } });
}
export async function renamePerson(uuid: string, name: string) { set({ overlay: await api.renamePerson(uuid, name) }); }

// ---- actions

let toastId = 0;
export function toast(text: string, o: Omit<Toast, 'id' | 'text'> = {}) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, ...o }] }));
  setTimeout(() => dismiss(id), o.action || o.bad ? 8000 : 3500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export async function attempt(fn: () => Promise<unknown>) { try { await fn(); } catch (e) { toast(message(e), { bad: true }); } }
export const copy = (id: number) => attempt(async () => toast((await api.copy(id)) ? 'Photo copied' : 'Videos can’t be copied as an image. Drag the video out or export it.'));
export const select = (ids: Iterable<number>) => set({ selected: new Set(ids) });
export const openViewer = (ids: number[], at: number) => set({ viewer: { ids, at }, menu: null });
export function play(ids: number[], title = '', at = 0) {
  const { byId } = get();
  const start = ids[at], list = ids.filter((id) => !byId.get(id)!.missing);
  if (list.length) set({ slideshow: { ids: list, at: Math.max(0, list.indexOf(start)), title }, menu: null });
}
