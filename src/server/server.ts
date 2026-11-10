import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { Asset, ExportFormat, ExportRequest, Progress } from '../shared/types';
import { Core } from '../main/core';
import { DEFAULTS } from '../main/store';
import { Auth, type Session } from './auth';
import { zip, ZIP_LIMIT, type ZipItem } from './zip';

const env = (k: string, or: string) => process.env[k] || or;
const PORT = Number(env('PORT', '8080')), LIBRARY = env('LIBRARY', '/library'), DATA = env('DATA', '/data'), CACHE = env('CACHE', '/cache'), SHARED = env('SHARED', '/shared');
const run = promisify(execFile), squeeze = promisify(gzip);
const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const progress: Partial<Record<Progress['job'], Progress>> = {};
const auth = new Auth(DATA);
const ff = (args: string[], timeout: number) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], { encoding: 'buffer', maxBuffer: 64e6, timeout });

const core = new Core({
  code: __dirname, renderer: path.join(__dirname, '..', 'renderer'),
  folders: () => ({ cache: CACHE, changes: path.join(SHARED, 'my-changes.json') }),
  onProgress: (p) => { progress[p.job] = p; },
  grabFrame: async (id) => {
    const a = core.media.get(id)!, file = core.media.file(a);
    const { stdout } = await ff(['-ss', String(Math.min(0.6, a.dur / 3).toFixed(2)), '-i', file, '-frames:v', '1', '-vf', "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease", '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', '-'], 30000);
    if (!stdout.length) throw new Error('Video could not be decoded');
    return new Uint8Array(stdout);
  },
});

let ready: Promise<unknown>;
const load = (rescan = false) => (ready = core.open(LIBRARY, rescan).then((m) => {
  delete progress.load;
  if (!m) throw new Error('No photo library is mounted. Check the /library mount.');
}));
load().catch((e) => console.error(e.message));

// ---- videos a browser can't play, converted once and kept

const converting = new Map<string, Promise<void>>(), broken = new Set<string>();
const convertedPath = (a: Asset, original: boolean) => path.join(CACHE, 'h264', `${a.id}${original ? '-original' : ''}.mp4`);
let chain: Promise<unknown> = Promise.resolve();
async function convert(a: Asset, original: boolean): Promise<'ready' | 'working' | 'failed'> {
  const to = convertedPath(a, original);
  if (await fsp.stat(to).catch(() => null)) return 'ready';
  if (broken.has(to)) return 'failed';
  if (!converting.has(to)) {
    const job = chain.catch(() => {}).then(async () => {
      await fsp.mkdir(path.dirname(to), { recursive: true });
      await ff(['-y', '-i', core.media.file(a, !original), '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-vf', "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', `${to}.tmp`], 3600000);
      await fsp.rename(`${to}.tmp`, to);
    });
    chain = job;
    converting.set(to, job);
    job.catch((e) => { console.error(`convert ${a.id}: ${e.message?.slice(0, 200)}`); broken.add(to); }).finally(() => converting.delete(to));
  }
  return 'working';
}

// ---- downloads

const FORMATS = new Set<ExportFormat>(['current', 'original', 'jpeg']);
function parts(a: Asset, format: ExportFormat, live: boolean): ZipItem[] {
  if (!FORMATS.has(format)) throw fail(400, 'Unknown format');
  const src = core.media.file(a, format !== 'original'), stem = path.parse(a.name).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'photo', date = new Date(a.t);
  const out: ZipItem[] = [format === 'jpeg' && !a.video && !/\.(jpe?g|gif)$/i.test(src)
    ? { name: `${stem}.jpg`, date, data: () => core.media.jpeg(a, true) } : { name: stem + path.extname(src), date, data: src }];
  const mov = live && a.live ? core.media.liveFile(a, format !== 'original') : null;
  if (mov) out.push({ name: stem + path.extname(mov), date, data: mov });
  return out;
}
const bundles = new Map<string, { owner: string; items: ZipItem[]; expires: number }>();
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

// ---- what a signed-in browser may call

const methods: Record<string, (s: Session, ...args: any[]) => unknown> = {
  state: () => core.state(DEFAULTS),
  open: async (s, rescan?: boolean) => { s.hidden = false; await (rescan === true ? load(true) : ready); return core.manifest(); },
  search: (_s, q) => core.search(q),
  details: async (s, id: number) => ({ ...(await core.details(Number(id), s)), file: '', editedFile: null }),
  duplicates: () => core.duplicates(),
  unlockHidden: (s, code) => core.unlock(code, s),
  lockHidden: (s) => { s.hidden = false; },
  setPasscode: (_s, a, b) => core.setPasscode(a, b),
  setFavorite: (_s, uuids, on) => core.setFavorite(uuids, on),
  saveAlbums: (_s, albums) => core.saveAlbums(albums),
  renamePerson: (_s, uuid, name) => core.renamePerson(uuid, name),
  progress: () => ({ ...progress, preparing: core.preparing }),
  prepare: () => { if (!core.preparing) void core.prepare().catch((e) => console.error('prepare:', e.message)).finally(() => { delete progress.prepare; }); },
  cancel: () => { core.preparing = false; },
  cacheSize: () => core.cacheSize(),
  clearCache: () => core.clearCache(),
  convert: (s, id: number, original: boolean) => { const a = core.need(Number(id), s); if (!a.video) throw fail(400, 'Not a video'); return convert(a, !!original); },
  bundle: async (s, req: ExportRequest) => {
    const list = req.ids.map((id) => core.need(Number(id), s)).filter((a) => !a.missing);
    if (!list.length) throw fail(400, 'None of these files are in the backup');
    if (list.length > 60000) throw fail(400, 'Choose fewer items');
    const items = list.flatMap((a) => parts(a, req.format, !!req.live));
    let total = 0;
    for (const i of items) if (typeof i.data === 'string') total += (await fsp.stat(i.data)).size; else total += 8e6;
    if (total > ZIP_LIMIT) throw fail(400, `That is ${(total / 1e9).toFixed(1)} GB. Choose up to 3.9 GB at a time.`);
    for (const [k, b] of bundles) if (b.expires < Date.now()) bundles.delete(k);
    const token = randomBytes(18).toString('base64url');
    bundles.set(token, { owner: s.hash, items, expires: Date.now() + 600000 });
    return token;
  },
};

const HEADERS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow, noarchive', 'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

async function body(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 8e6) throw fail(413, 'Too much data'); chunks.push(c as Buffer); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { throw fail(400, 'Bad request'); }
}
async function json(req: http.IncomingMessage, res: http.ServerResponse, value: unknown, status = 200, extra: Record<string, string> = {}) {
  let data: Buffer = Buffer.from(JSON.stringify(value ?? null));
  const zipped = data.length > 2048 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  if (zipped) data = await squeeze(data, { level: 5 });
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-length': data.length, ...(zipped ? { 'content-encoding': 'gzip' } : {}), ...extra });
  res.end(data);
}
async function reply(res: http.ServerResponse, r: Response, headOnly: boolean, extra: Record<string, string> = {}) {
  res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...extra });
  if (headOnly || !r.body) { await r.body?.cancel(); return void res.end(); }
  await pipeline(Readable.fromWeb(r.body as any), res).catch(() => {}); // the browser went away: normal while scrubbing video
}

async function route(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://gallery'), p = url.pathname;
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  if (p === '/healthz') return json(req, res, { ok: true });
  if (p === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return void res.end('User-agent: *\nDisallow: /\n'); }
  const session = auth.session(req.headers.cookie);

  if (p.startsWith('/api/')) {
    // A custom header can't be sent by another site's form or link, which rules out forged requests.
    if (req.method !== 'POST' || req.headers['x-gallery'] !== '1' || !['same-origin', undefined].includes(req.headers['sec-fetch-site'] as any)) throw fail(403, 'Not allowed');
    const name = p.slice(5), args = await body(req);
    if (name === 'hello') return json(req, res, { needs: session ? null : auth.needsSetup ? 'setup' : 'login' });
    if (name === 'login' || name === 'setup') {
      const token = name === 'login' ? auth.login(args?.password) : auth.setup(args?.code, args?.password);
      return json(req, res, true, 200, { 'set-cookie': Auth.cookie(token) });
    }
    if (!session) throw fail(401, 'Sign in first');
    if (name === 'logout') { auth.logout(session); return json(req, res, true, 200, { 'set-cookie': Auth.cookie(null), 'clear-site-data': '"cache"' }); }
    const fn = Object.hasOwn(methods, name) ? methods[name] : null;
    if (!fn) throw fail(404, 'No such action');
    return json(req, res, await fn(session, ...(Array.isArray(args) ? args : [])));
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(405, 'Not allowed');
  const head = req.method === 'HEAD';
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const request = new Request(`http://gallery${req.url}`, { headers: req.headers.range ? { range: req.headers.range } : {}, signal: abort.signal });
  if (!p.startsWith('/_m/')) return reply(res, await core.media.handle(request, { hidden: false }), head);

  if (!session) throw fail(401, 'Sign in first');
  await ready;
  const [, , kind, key] = p.split('/');
  if (kind === 'zip') {
    const b = bundles.get(key);
    if (!b || b.owner !== session.hash || b.expires < Date.now()) throw fail(404, 'This download has expired. Export again.');
    res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': attachment('iPhone Gallery.zip'), 'cache-control': 'no-store' });
    if (head) return void res.end();
    return void (await pipeline(Readable.from(zip(b.items)), res).catch((e) => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('zip:', e.message); }));
  }
  if (kind === 'download' || kind === 'h264') {
    const a = core.need(Number(key), session);
    if (kind === 'h264') return reply(res, await core.media.stream(convertedPath(a, url.searchParams.get('v') === 'original'), request, 'video/mp4'), head);
    const item = parts(a, (url.searchParams.get('f') ?? 'current') as ExportFormat, false)[0], extra = { 'content-disposition': attachment(item.name), 'cache-control': 'no-store' };
    if (typeof item.data === 'string') return reply(res, await core.media.stream(item.data, request, MIME[path.extname(item.data).toLowerCase()] ?? 'application/octet-stream'), head, extra);
    const data = await item.data();
    return reply(res, new Response(data as any, { headers: { 'content-type': 'image/jpeg', 'content-length': String(data.byteLength) } }), head, extra);
  }
  return reply(res, await core.media.handle(request, session), head);
}
const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.heic': 'image/heic', '.gif': 'image/gif', '.webp': 'image/webp', '.mov': 'video/quicktime', '.mp4': 'video/mp4' };

const server = http.createServer((req, res) => {
  route(req, res).catch((e) => {
    const status = e.status ?? 500;
    // Log what failed, never file names or search words.
    if (status === 500) console.error(`${req.method} ${req.url?.split('?')[0]}: ${e.message}`);
    if (res.headersSent) return void res.destroy();
    void json(req, res, { error: e.message }, status);
  });
});
server.requestTimeout = 0;
server.listen(PORT, () => console.log(`Listening on ${PORT}.`));
for (const s of ['SIGTERM', 'SIGINT'] as const) process.on(s, () => { server.close(); server.closeAllConnections(); void core.stop().finally(() => process.exit(0)); });
