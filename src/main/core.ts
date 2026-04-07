import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AppState, Asset, Details, LocalAlbum, Manifest, Overlay, Progress, SearchQuery, SearchResult, Settings } from '../shared/types';
import { findMedia } from './locate';
import { Media, type Library } from './media';
import { WorkerClient } from './rpc';
import { OverlayStore } from './store';

/** One person looking at the library. Unlocking hidden photos in one browser must not unlock them in another. */
export interface Viewer { hidden: boolean; }

export interface CoreOptions {
  /** Folder holding the bundled workers. */
  code: string;
  renderer: string;
  /** Where this library's cache and the person's own changes go. */
  folders: (root: string) => { cache: string; changes: string };
  grabFrame: (id: number) => Promise<Uint8Array>;
  onProgress: (p: Progress) => void;
}

/** Everything the desktop app and the web server have in common. */
export class Core {
  readonly media: Media;
  private db: WorkerClient;
  private overlayStore: OverlayStore | null = null;
  private names = '';
  private queue: Promise<unknown> = Promise.resolve();
  library: Library | null = null;
  cacheDir = '';
  preparing = false;

  constructor(private o: CoreOptions) {
    this.media = new Media(path.join(o.code, 'image.worker.cjs'), o.renderer, o.grabFrame);
    this.db = new WorkerClient(path.join(o.code, 'library.worker.cjs'), o.onProgress);
  }

  open(from: string | null, rescan = false): Promise<Manifest | null> {
    const next = this.queue.catch(() => null).then(async () => {
      const root = from ? findMedia(from) : null;
      if (!root) return null;
      const { cache, changes } = this.o.folders(root);
      this.preparing = false;
      this.overlayStore = new OverlayStore(changes);
      this.cacheDir = cache;
      const people = this.overlayStore.public.people;
      this.names = JSON.stringify(people);
      this.library = await this.db.call<Library>('open', root, cache, people, rescan);
      await this.media.use(this.library, cache);
      void this.db.call('warm').catch((e) => console.error('Search index:', e));
      return this.manifest();
    });
    this.queue = next;
    return next;
  }

  /** What a window or browser may know. Hidden photos stay on this side until they are unlocked. */
  manifest(): Manifest {
    const { manifest } = this.lib();
    const hidden = new Set(manifest.assets.filter((a) => a.hidden).map((a) => a.id));
    const shown = (ids: number[]) => ids.filter((id) => !hidden.has(id));
    return {
      ...manifest,
      assets: manifest.assets.filter((a) => !a.hidden),
      albums: manifest.albums.map((a) => ({ ...a, assets: shown(a.assets) })),
      people: manifest.people.map((p) => ({ ...p, assets: shown(p.assets) })).filter((p) => p.assets.length),
    };
  }

  private lib() { if (!this.library) throw new Error('No library is open'); return this.library; }
  overlay() { if (!this.overlayStore) throw new Error('No library is open'); return this.overlayStore; }
  need(id: number, v: Viewer): Asset { const a = this.media.allowed(id, v); if (!a) throw new Error('This photo is not available'); return a; }

  state(settings: Settings): AppState {
    const o = this.overlayStore;
    if (o) this.syncNames(o.public);
    return { settings, overlay: o?.public ?? { favorites: {}, albums: [], people: {} }, hasPasscode: o?.hasPasscode ?? false };
  }
  private syncNames(o: Overlay) {
    const names = JSON.stringify(o.people);
    if (names === this.names) return;
    this.names = names;
    void this.db.call('setNames', o.people);
  }

  search(q: SearchQuery): Promise<SearchResult> { return this.db.call('search', { text: String(q.text ?? '').slice(0, 200), chips: (q.chips ?? []).map(Number).slice(0, 20) }); }
  async details(id: number, v: Viewer): Promise<Details> {
    this.need(id, v);
    return this.db.call<Details>('details', id);
  }
  duplicates(): Promise<number[][]> { return this.db.call('duplicates'); }

  unlock(code: string | null, v: Viewer): Asset[] | null {
    if (!this.overlay().check(code)) return null;
    v.hidden = true;
    return this.lib().manifest.assets.filter((a) => a.hidden);
  }
  setPasscode(current: string | null, next: string | null) { return this.overlay().setPasscode(current, next); }
  setFavorite(uuids: string[], on: boolean) { return this.overlay().setFavorite(uuids.map(String), !!on); }
  saveAlbums(albums: LocalAlbum[]) { return this.overlay().saveAlbums(albums); }
  renamePerson(uuid: string, name: string) { const o = this.overlay().renamePerson(String(uuid), String(name)); this.syncNames(o); return o; }

  async prepare(): Promise<number> {
    if (this.preparing) return 0;
    this.preparing = true;
    const list = this.lib().manifest.assets.filter((a) => !a.hidden && !a.trashed && !a.missing);
    let i = 0, done = 0, failed = 0;
    await Promise.all(Array.from({ length: 5 }, async () => {
      while (this.preparing && i < list.length) {
        const a = list[i++];
        if (!this.media.hasThumb(a.id, 256)) await this.media.thumb(a, 256, { low: true }).catch(() => failed++);
        if (++done % 20 === 0 || done === list.length) this.o.onProgress({ job: 'prepare', label: 'Preparing thumbnails', done, total: list.length });
      }
    }));
    this.preparing = false;
    return failed;
  }
  async cacheSize(): Promise<number> {
    let total = 0;
    const walk = async (dir: string): Promise<void> => {
      for (const f of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) await walk(p); else total += (await fsp.stat(p).catch(() => null))?.size ?? 0;
      }
    };
    await walk(path.join(this.cacheDir, 'thumbs'));
    return total;
  }
  async clearCache() { if (this.cacheDir) await fsp.rm(path.join(this.cacheDir, 'thumbs'), { recursive: true, force: true }); }

  async stop() { await this.media.stop(); await this.db.stop(); }
}
