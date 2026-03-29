import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Asset, Manifest } from '../shared/types';
import { TinyThumbs } from './ithmb';
import { WorkerClient } from './rpc';

export interface Face { asset: number; x: number; y: number; size: number; sw: number; sh: number; }
export interface Library {
  manifest: Manifest;
  files: { edited: Record<number, string>; live: Record<number, string>; poster: Record<number, string>; editedLive: Record<number, string> };
  faces: Record<number, Face>;
}

/** Newest request first: while scrolling, what was asked for last is what is on screen now. */
class Pool {
  private workers: WorkerClient[];
  private queue: { run: (w: WorkerClient) => Promise<void>; low: boolean }[] = [];
  private busy = new Set<WorkerClient>();
  constructor(file: string, n: number) { this.workers = Array.from({ length: n }, () => new WorkerClient(file)); }

  run<T>(method: string, args: any[], opts: { low?: boolean; signal?: AbortSignal } = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        low: !!opts.low,
        run: async (w) => {
          if (opts.signal?.aborted) return reject(new Error('aborted'));
          await w.call<T>(method, ...args).then(resolve, reject);
        },
      });
      this.pump();
    });
  }
  private pump() {
    for (const w of this.workers) {
      if (this.busy.has(w) || !this.queue.length) continue;
      let i = this.queue.length - 1;
      while (i > 0 && this.queue[i].low) i--;
      const [job] = this.queue.splice(this.queue[i].low ? this.queue.length - 1 : i, 1);
      this.busy.add(w);
      void job.run(w).finally(() => { this.busy.delete(w); this.pump(); });
    }
  }
  stop() { return Promise.all(this.workers.map((w) => w.stop())); }
}

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.mov': 'video/mp4', '.mp4': 'video/mp4', '.m4v': 'video/mp4',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const KIND_MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
const notFound = () => new Response('Not found', { status: 404 });
const bytes = (b: Uint8Array, type: string, cache = 'private, max-age=31536000') =>
  new Response(b as any, { headers: { 'content-type': type, 'content-length': String(b.byteLength), 'cache-control': cache } });

export class Media {
  private pool: Pool;
  private tiny: TinyThumbs | null = null;
  private assets = new Map<number, Asset>();
  private lib: Library | null = null;
  private inflight = new Map<string, Promise<Uint8Array>>();
  private views = new Map<string, Uint8Array>();
  private viewBytes = 0;
  private cacheDir = '';

  constructor(workerFile: string, private rendererDir: string, private grabFrame: (id: number) => Promise<Uint8Array>) {
    this.pool = new Pool(workerFile, Math.max(2, Math.min(4, os.cpus().length - 2)));
  }

  async use(lib: Library, cacheDir: string) {
    await this.tiny?.close();
    this.lib = lib;
    this.cacheDir = cacheDir;
    this.assets = new Map(lib.manifest.assets.map((a) => [a.id, a]));
    this.views.clear();
    this.viewBytes = 0;
    this.tiny = await TinyThumbs.open(lib.manifest.root);
  }

  get(id: number) { return this.assets.get(id); }
  /** The one gate for hidden photos: every route and file action goes through it. */
  allowed(id: number, v: { hidden: boolean }): Asset | null {
    const a = this.assets.get(id);
    return a && (!a.hidden || v.hidden) ? a : null;
  }
  file(a: Asset, edited = true) {
    const rel = (edited && this.lib!.files.edited[a.id]) || a.path;
    return path.join(this.lib!.manifest.root, rel);
  }
  liveFile(a: Asset, edited = true): string | null {
    const f = (edited && this.lib!.files.editedLive[a.id]) || this.lib!.files.live[a.id];
    return f ? path.join(this.lib!.manifest.root, f) : null;
  }

  private thumbPath(id: number, size: number) { return path.join(this.cacheDir, 'thumbs', String(size), String(id % 100), `${id}.jpg`); }

  async thumb(a: Asset, size: number, opts: { low?: boolean; signal?: AbortSignal } = {}): Promise<Uint8Array> {
    const file = this.thumbPath(a.id, size);
    const hit = await fsp.readFile(file).catch(() => null);
    if (hit?.length) return hit;
    const key = `${a.id}:${size}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const job = (async () => {
      let src: string | Uint8Array = this.file(a);
      if (a.video) {
        const poster = this.lib!.files.poster[a.id];
        const posterFile = poster && path.join(this.lib!.manifest.root, poster, '5005.JPG');
        src = posterFile && size <= 360 && fs.existsSync(posterFile) ? posterFile : await this.grabFrame(a.id);
      }
      const out = await this.pool.run<Uint8Array>('thumb', [src, size], opts);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file + '.tmp', out);
      await fsp.rename(file + '.tmp', file);
      return out;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  hasThumb(id: number, size: number) { return fs.existsSync(this.thumbPath(id, size)); }

  /** A JPEG of the photo at full size, for formats Chromium cannot decode. */
  async jpeg(a: Asset, edited: boolean): Promise<Uint8Array> {
    const key = `${a.id}:${edited}`;
    const hit = this.views.get(key);
    if (hit) { this.views.delete(key); this.views.set(key, hit); return hit; }
    const running = this.inflight.get(`v${key}`);
    if (running) return running;
    const job = this.pool.run<Uint8Array>('full', [this.file(a, edited)]).finally(() => this.inflight.delete(`v${key}`));
    this.inflight.set(`v${key}`, job);
    const out = await job;
    this.views.set(key, out);
    this.viewBytes += out.byteLength;
    while (this.viewBytes > 300e6 && this.views.size > 1) {
      const [k, v] = this.views.entries().next().value!;
      this.views.delete(k);
      this.viewBytes -= v.byteLength;
    }
    return out;
  }

  png(a: Asset) { return this.pool.run<Uint8Array>('png', [this.file(a)]); }

  private async view(a: Asset, edited: boolean): Promise<Response> {
    const file = this.file(a, edited);
    const kind = await this.pool.run<string>('kind', [file]);
    if (KIND_MIME[kind]) return bytes(await fsp.readFile(file), KIND_MIME[kind]);
    return bytes(await this.jpeg(a, edited), 'image/jpeg');
  }

  private async face(personId: number): Promise<Response> {
    const f = this.lib!.faces[personId];
    const a = f && this.assets.get(f.asset);
    if (!a || a.missing || a.video || a.hidden) return notFound();
    const file = path.join(this.cacheDir, 'thumbs', 'faces', `${personId}.jpg`);
    const hit = await fsp.readFile(file).catch(() => null);
    if (hit) return bytes(hit, 'image/jpeg');
    // Face positions were measured on one version of the photo; a cropped edit has a different shape.
    const shape = f.sw / f.sh, edited = a.edited && Math.abs(a.w / a.h - shape) < 0.02;
    const out = await this.pool.run<Uint8Array>('face', [this.file(a, edited), f.x, f.y, f.size]);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, out);
    return bytes(out, 'image/jpeg');
  }

  /** Streams a file with byte ranges, which Chromium needs to seek in a video. */
  async stream(file: string, req: Request, type: string): Promise<Response> {
    const st = await fsp.stat(file).catch(() => null);
    if (!st) return notFound();
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
    let start = 0, end = st.size - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); } else start = Math.max(0, st.size - Number(m[2]));
      if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
    }
    const body = fs.createReadStream(file, { start, end, highWaterMark: 512 * 1024 });
    body.on('error', () => body.destroy());
    const headers: Record<string, string> = { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), 'cache-control': 'no-store' };
    if (m) headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
    return new Response(Readable.toWeb(body) as any, { status: m ? 206 : 200, headers });
  }

  async handle(req: Request, viewer: { hidden: boolean }): Promise<Response> {
    const res = await this.answer(req, viewer);
    const id = Number(/^\/_m\/(?:tiny|thumb|view)\/(\d+)/.exec(new URL(req.url).pathname)?.[1]);
    // Hidden photos must not stay behind in a browser's cache once they are locked again.
    if (this.assets.get(id)?.hidden) res.headers.set('cache-control', 'no-store');
    return res;
  }

  private async answer(req: Request, viewer: { hidden: boolean }): Promise<Response> {
    const url = new URL(req.url);
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
    if (parts[0] !== '_m') {
      const file = path.normalize(path.join(this.rendererDir, ...(parts.length ? parts : ['index.html'])));
      if (!file.startsWith(this.rendererDir + path.sep)) return notFound();
      const data = await fsp.readFile(file).catch(() => null);
      return data ? bytes(data, MIME[path.extname(file)] ?? 'application/octet-stream', 'no-cache') : notFound();
    }
    if (!this.lib) return notFound();
    const id = Number(parts[2]);
    try {
      if (parts[1] === 'face') return await this.face(id);
      const a = this.allowed(id, viewer);
      if (!a) return notFound();
      const edited = url.searchParams.get('v') !== 'original';
      switch (parts[1]) {
        case 'tiny': {
          const bmp = await this.tiny?.bmp(a.tiny, a.uuid);
          return bmp ? bytes(bmp, 'image/bmp') : a.missing ? notFound() : bytes(await this.thumb(a, 256), 'image/jpeg');
        }
        case 'thumb': {
          if (a.missing) return notFound();
          const size = Number(url.searchParams.get('s')) > 256 ? 720 : 256;
          return bytes(await this.thumb(a, size, { signal: req.signal }), 'image/jpeg');
        }
        case 'view': return a.video || a.missing ? notFound() : await this.view(a, edited);
        case 'video': return a.video && !a.missing ? await this.stream(this.file(a, edited), req, 'video/mp4') : notFound();
        case 'png': return a.video || a.missing ? notFound() : bytes(await this.png(a), 'image/png', 'no-store');
        case 'live': { const f = this.liveFile(a, edited); return f ? await this.stream(f, req, 'video/mp4') : notFound(); }
      }
    } catch (e: any) {
      if (e?.message !== 'aborted') console.error(`${parts.join('/')}: ${e?.message ?? e}`);
      return new Response('Could not read this file', { status: 500 });
    }
    return notFound();
  }

  async stop() { await this.pool.stop(); await this.tiny?.close(); }
}
