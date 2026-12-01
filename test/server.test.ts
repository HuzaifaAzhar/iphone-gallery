import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const ROOT = process.env.PROJECT!, PORT = 18300 + (process.pid % 500), BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-server-')), lib = path.join(dir, 'Media');
let child: ChildProcess, made: { hidden: number[]; uuids: string[]; dupId: number; formats: Record<string, number> }, cookie = '', before_: string;
const PASSWORD = '8 chars!'; // the shortest allowed

const snapshot = () => {
  const h = createHash('sha1');
  for (const f of (fs.readdirSync(lib, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((x) => x.isFile()).map((x) => path.join(x.parentPath, x.name)).sort()) { const s = fs.statSync(f); h.update(`${f}:${s.size}:${s.mtimeMs}\n`); }
  return h.digest('hex');
};
const api = async (name: string, body: unknown = [], o: { cookie?: string; headers?: Record<string, string> } = {}) => {
  const r = await fetch(`${BASE}/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gallery': '1', cookie: o.cookie ?? cookie, ...o.headers }, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '', raw: r.headers.get('set-cookie') ?? '' };
};
const get = (p: string, headers: Record<string, string> = {}) => fetch(BASE + p, { headers: { cookie, ...headers } });

before(async () => {
  made = await (await import(pathToFileURL(path.join(ROOT, 'test/fixture.mjs')).href)).makeLibrary(lib, 300);
  before_ = snapshot();
  child = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'dist/main/server.cjs')], { env: { ...process.env, PORT: String(PORT), LIBRARY: lib, DATA: path.join(dir, 'data'), CACHE: path.join(dir, 'cache'), SHARED: path.join(dir, 'shared') }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100; i++) { if (await fetch(`${BASE}/healthz`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
after(() => { child?.kill(); });

test('nothing personal is served before signing in', async () => {
  for (const p of ['/_m/tiny/1', '/_m/thumb/1', '/_m/view/1', '/_m/video/7', '/_m/download/1', '/_m/face/1', '/_m/zip/x']) assert.equal((await get(p)).status, 401, p);
  for (const m of ['open', 'state', 'search', 'details', 'unlockHidden', 'bundle', 'progress']) assert.equal((await api(m)).status, 401, m);
  assert.equal((await get('/index.html')).status, 200);
  assert.equal((await get('/..%2f..%2fpackage.json')).status, 404);
  assert.equal((await get('/%2e%2e/main/server.cjs')).status, 404);
});

test('setup needs the code from the PC, once, and login needs the password', async () => {
  assert.equal((await api('hello', null)).data.needs, 'setup');
  const file = path.join(dir, 'data/setup-code.txt'), code = fs.readFileSync(file, 'utf8').trim();
  assert.equal((await api('setup', { code: 'WRONGCODE1', password: PASSWORD })).status, 401);
  assert.equal((await api('setup', { code, password: '7 chars' })).status, 400);
  const r = await api('setup', { code, password: PASSWORD });
  assert.equal(r.status, 200);
  assert.match(r.raw, /HttpOnly; Secure; SameSite=Lax/);
  assert.ok(!fs.existsSync(file));
  assert.equal((await api('setup', { code, password: PASSWORD })).status, 409);
  assert.equal((await api('login', { password: 'nope' })).status, 401);
  cookie = (await api('login', { password: PASSWORD })).cookie;
  assert.equal((await api('hello', null)).data.needs, null);
  assert.ok(!fs.readFileSync(path.join(dir, 'data/auth.json'), 'utf8').includes(cookie.split('=')[1]));
});

test('requests from other sites are refused', async () => {
  assert.equal((await fetch(`${BASE}/api/state`, { method: 'POST', headers: { cookie }, body: '[]' })).status, 403);
  assert.equal((await api('state', [], { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await api('constructor')).status, 404);
});

test('hidden photos stay out of everything until unlocked, and only for that browser', async () => {
  const m = (await api('open')).data, id = made.hidden[0], ids = new Set(m.assets.map((a: any) => a.id));
  assert.equal(m.hiddenCount, made.hidden.length);
  for (const h of made.hidden) assert.ok(!ids.has(h));
  for (const g of [...m.albums, ...m.people, ...m.memories]) for (const x of g.assets) assert.ok(ids.has(x) || m.assets.length === 0, 'collection mentions a hidden photo');
  const text = JSON.stringify(m);
  assert.ok(!text.includes(made.uuids[id - 1]));
  for (const p of ['tiny', 'thumb', 'view', 'download', 'png']) assert.ok([404, 500].includes((await get(`/_m/${p}/${id}`)).status), p);
  assert.equal((await api('details', [id])).status, 500);
  assert.equal((await api('bundle', [{ ids: [id], format: 'current', live: false }])).status, 500);
  for (const q of ['mountain', 'photos', '2024', 'img']) for (const x of (await api('search', [{ text: q, chips: [] }])).data.ids) assert.ok(!made.hidden.includes(x));

  assert.equal((await api('setPasscode', [null, '7391'])).data, true);
  assert.equal((await api('unlockHidden', [null])).data, null);
  assert.equal((await api('unlockHidden', ['1111'])).data, null);
  const other = (await api('login', { password: PASSWORD })).cookie;
  assert.equal((await api('unlockHidden', ['7391'])).data.length, made.hidden.length);
  const seen = await get(`/_m/thumb/${id}`);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${BASE}/_m/thumb/${id}`, { headers: { cookie: other } })).status, 404);
  await api('lockHidden');
  assert.equal((await get(`/_m/thumb/${id}`)).status, 404);
});

test('every kind of file comes back as an upright picture', async () => {
  const px = async (p: string) => { const r = await get(p); assert.equal(r.status, 200, p); const { data, info } = await sharp(Buffer.from(await r.arrayBuffer())).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { w: info.width, h: info.height, at: (x: number, y: number) => [...data.subarray((Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 3).subarray(0, 3)] }; };
  const near = (a: number[], b: number[]) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 30), `${a} is not ${b}`);
  for (const p of ['/_m/view/4', '/_m/thumb/4?s=256', '/_m/thumb/4?s=720', '/_m/png/4']) {
    const q = await px(p);
    near(q.at(0.25, 0.25), [220, 40, 40]); near(q.at(0.75, 0.25), [40, 180, 70]); near(q.at(0.25, 0.75), [40, 80, 220]); near(q.at(0.75, 0.75), [240, 210, 60]);
  }
  const full = await px('/_m/view/4');
  assert.deepEqual([full.w, full.h], [1536, 2048]);
  const raw = await px('/_m/view/11'); // stored sideways with an orientation of 6
  assert.ok(raw.h > raw.w);
  const edited = await px('/_m/view/3'), original = await px('/_m/view/3?v=original');
  const [r, g, b] = edited.at(0.5, 0.9);
  assert.ok(Math.abs(r - g) < 6 && Math.abs(g - b) < 6, 'the edit is greyscale');
  assert.notDeepEqual([edited.w, edited.h], [original.w, original.h]);
  near((await px('/_m/face/1')).at(0.5, 0.5), [232, 184, 144]);
  near((await px('/_m/face/1')).at(0.03, 0.03), [92, 127, 138]);
});

test('GIF, WebP, AVIF and TIFF open, and animations keep their frames', async () => {
  const mime: Record<string, string> = { GIF: 'image/gif', WEBP: 'image/webp', AVIF: 'image/avif', TIFF: 'image/jpeg' };
  assert.equal(Object.keys(made.formats).length, 4);
  for (const [ext, id] of Object.entries(made.formats)) {
    for (const p of [`/_m/view/${id}`, `/_m/thumb/${id}?s=256`, `/_m/tiny/${id}`]) {
      const r = await get(p), data = Buffer.from(await r.arrayBuffer());
      assert.equal(r.status, 200, `${ext} ${p}`);
      if (p.includes('view')) { assert.equal(r.headers.get('content-type'), mime[ext]); if (ext === 'GIF' || ext === 'WEBP') assert.equal((await sharp(data).metadata()).pages, 2, `${ext} still moves`); }
      const { data: px, info } = await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true }), at = (x: number) => [...px.subarray((60 * info.width + x) * 3).subarray(0, 3)];
      assert.ok(at(30)[0] > 190 && at(30)[2] < 80 && at(170)[2] > 190 && at(170)[0] < 80, `${ext} ${p}: ${at(30)} ${at(170)}`);
    }
  }
});

test('Apple’s own thumbnails decode, and a record for another photo is refused', async () => {
  const r = await get('/_m/tiny/1');
  assert.equal(r.headers.get('content-type'), 'image/bmp');
  const b = Buffer.from(await r.arrayBuffer());
  assert.equal(b.length, 54 + 124 * 124 * 4);
  assert.equal((await get(`/_m/tiny/${made.dupId}`)).headers.get('content-type'), 'image/jpeg'); // no record: falls back
});

test('video supports the byte ranges phones ask for', async () => {
  const all = Buffer.from(await (await get('/_m/video/7')).arrayBuffer());
  const part = await get('/_m/video/7', { range: 'bytes=100-199' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 100-199/${all.length}`);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), all.subarray(100, 200));
  assert.deepEqual(Buffer.from(await (await get('/_m/video/7', { range: 'bytes=-50' })).arrayBuffer()), all.subarray(-50));
  assert.equal((await get('/_m/video/7', { range: `bytes=${all.length}-` })).status, 416);
});

test('search, details and duplicates', async () => {
  const s = async (text: string, chips: number[] = []) => (await api('search', [{ text, chips }])).data;
  const seaside = await s('seaside'), beach = await s('beach');
  assert.ok(beach.ids.length > 20);
  assert.deepEqual(seaside.ids, beach.ids, 'synonyms find the same photos');
  assert.ok((await s('port ellery beach')).ids.length < beach.ids.length);
  assert.equal((await s('mira')).suggestions[0].kind, 'Person');
  assert.deepEqual((await s('', [beach.suggestions[0].gid])).ids, beach.ids);
  assert.equal((await s('zzzz')).ids.length, 0);
  const d = (await api('details', [2])).data;
  assert.deepEqual([d.caption, d.keywords, d.file], ['Fog lifting off the harbour', ['harbour'], '']);
  await api('renamePerson', ['P-1', 'Tobin Hale']);
  assert.equal((await s('tobin')).suggestions[0].kind, 'Person');
});

test('a ZIP holds every file once, intact', async () => {
  const token = (await api('bundle', [{ ids: [1, 2, 3, 4, 7], format: 'jpeg', live: true }])).data;
  const zip = Buffer.from(await (await get(`/_m/zip/${token}`)).arrayBuffer());
  const names: string[] = [];
  for (let at = zip.readUInt32LE(zip.length - 6), n = zip.readUInt16LE(zip.length - 12); n > 0; n--) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const len = zip.readUInt16LE(at + 28), local = zip.readUInt32LE(at + 42), size = zip.readUInt32LE(at + 20), name = zip.toString('utf8', at + 46, at + 46 + len);
    names.push(name);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    if (name === 'IMG_0001.JPG') assert.deepEqual(zip.subarray(local + 30 + len, local + 30 + len + size), fs.readFileSync(path.join(lib, 'DCIM/100APPLE/IMG_0001.JPG')));
    at += 46 + len;
  }
  assert.deepEqual(names.sort(), ['IMG_0001.JPG', 'IMG_0002.JPG', 'IMG_0002.MOV', 'IMG_0003.jpg', 'IMG_0004.jpg', 'IMG_0007.MP4']);
  assert.equal((await fetch(`${BASE}/_m/zip/${token}`, { headers: { cookie: (await api('login', { password: PASSWORD })).cookie } })).status, 404);
});

test('signing out ends the session, and guessing is slowed down', async () => {
  const c = (await api('login', { password: PASSWORD })).cookie;
  await api('logout', null, { cookie: c });
  assert.equal((await api('state', [], { cookie: c })).status, 401);
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await api('login', { password: `guess${i}` })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
  assert.equal((await api('login', { password: PASSWORD })).status, 429);
  assert.equal((await api('state')).status, 200, 'someone already signed in is not affected');
});

test('the backup folder is exactly as it was', () => { assert.equal(snapshot(), before_); });
