import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { Album, Asset, Details, Manifest, MediaType, Memory, Person, SearchHit, SearchQuery, SearchResult } from '../shared/types';
import { readPlace } from './bplist';
import { emit, serve } from './rpc';

const APPLE_EPOCH = 978307200;
const CACHE_VERSION = 3;

type Row = Record<string, any>;
interface Files { edited: Record<number, string>; live: Record<number, string>; poster: Record<number, string>; editedLive: Record<number, string>; }
interface Loaded { manifest: Manifest; files: Files; faces: Record<number, Face>; }
interface Face { asset: number; x: number; y: number; size: number; sw: number; sh: number; }

let media = '';
let db: DatabaseSync | null = null;
let loaded: Loaded | null = null;
let byId = new Map<number, Asset>();
let index: SearchIndex | null = null;

const step = (label: string, done = 0, total = 0) => emit({ job: 'load', label, done, total });

/**
 * Opens a database without touching the backup. SQLite creates -shm/-wal files beside a WAL database even for
 * reads, so: no pending WAL means open in place as immutable, otherwise work on a private copy.
 */
async function openReadOnly(file: string, cacheDir: string): Promise<DatabaseSync> {
  const wal = await fsp.stat(file + '-wal').catch(() => null);
  if (!wal?.size) {
    const url = pathToFileURL(file);
    url.searchParams.set('immutable', '1');
    return new DatabaseSync(url, { readOnly: true });
  }
  const st = await fsp.stat(file);
  const copy = path.join(cacheDir, `${path.basename(file)}-${st.size}-${Math.round(st.mtimeMs)}-${wal.size}.db`);
  if (!fs.existsSync(copy)) {
    await fsp.copyFile(file + '-wal', copy + '.tmp-wal');
    await fsp.copyFile(file, copy + '.tmp');
    const merge = new DatabaseSync(copy + '.tmp');
    merge.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;');
    merge.close();
    await fsp.rename(copy + '.tmp', copy);
  }
  return new DatabaseSync(copy, { readOnly: true });
}

const columns = (d: DatabaseSync, table: string) =>
  new Set((d.prepare(`PRAGMA table_info("${table}")`).all() as Row[]).map((r) => r.name as string));

/** Core Data numbers its join tables differently in each iOS version, so find them by shape. */
function joinTable(d: DatabaseSync, tablePattern: RegExp, a: RegExp, b: RegExp) {
  for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Row[]) {
    if (!tablePattern.test(name)) continue;
    const cols = [...columns(d, name)];
    const ca = cols.find((c) => a.test(c)), cb = cols.find((c) => b.test(c));
    if (ca && cb && ca !== cb) return { table: name as string, a: ca, b: cb };
  }
  return null;
}

async function names(dir: string): Promise<fs.Dirent[]> {
  return fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
}
/** Runs over items a few at a time: enough to queue reads, not enough to thrash a hard disk. */
async function each<T>(items: T[], fn: (t: T) => Promise<void>, n = 8) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

const APPS: Record<string, string> = {
  'net.whatsapp.WhatsApp': 'WhatsApp', 'com.hammerandchisel.discord': 'Discord', 'com.atebits.Tweetie2': 'Twitter',
  'com.toyopagroup.picaboo': 'Snapchat', 'com.burbn.instagram': 'Instagram', 'com.reddit.Reddit': 'Reddit',
  'com.apple.sharingd': 'AirDrop', 'com.apple.DocumentsApp': 'Files', 'com.apple.mobilesafari': 'Safari',
  'com.apple.MobileSMS': 'Messages', 'com.apple.mobileslideshow': 'Photos', 'com.apple.ShortcutsUI': 'Shortcuts',
  'com.apple.WorkflowKit.BackgroundShortcutRunner': 'Shortcuts',
};
const SYSTEM_SOURCES = new Set(['com.apple.camera', 'com.apple.springboard', 'com.apple.mobileslideshow', 'com.apple.assetsd']);
const PLAIN = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const MONTH = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'long' });
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);

async function build(d: DatabaseSync, root: string): Promise<Loaded> {
  step('Reading the photo database');
  const table = columns(d, 'ZASSET').size ? 'ZASSET' : 'ZGENERICASSET';
  const ac = columns(d, table), xc = columns(d, 'ZADDITIONALASSETATTRIBUTES'), ec = columns(d, 'ZEXTENDEDATTRIBUTES');
  if (!ac.size) throw new Error('This Photos.sqlite has no photo table that the app understands.');
  const A = (c: string, or = 'NULL') => (ac.has(c) ? `a.${c}` : or);
  const X = (c: string, or = 'NULL') => (xc.has(c) ? `x.${c}` : or);
  const E = (c: string, or = 'NULL') => (ec.has(c) ? `e.${c}` : or);
  const rows = d.prepare(`
    SELECT a.Z_PK id, a.ZUUID uuid, a.ZDIRECTORY dir, a.ZFILENAME file, a.ZDATECREATED created, ${A('ZADDEDDATE')} added,
      ${A('ZWIDTH', '0')} w, ${A('ZHEIGHT', '0')} h, ${A('ZDURATION', '0')} dur, a.ZKIND kind, ${A('ZKINDSUBTYPE', '0')} sub,
      ${A('ZPLAYBACKSTYLE', '0')} style, ${A('ZFAVORITE', '0')} fav, ${A('ZHIDDEN', '0')} hidden, ${A('ZTRASHEDSTATE', '0')} trashed,
      ${A('ZDEPTHTYPE', '0')} depth, ${A('ZDERIVEDCAMERACAPTUREDEVICE', '0')} front, ${A('ZLATITUDE')} lat, ${A('ZLONGITUDE')} lon,
      ${A('ZTHUMBNAILINDEX', '-1')} tiny, ${A('ZOVERALLAESTHETICSCORE', '0')} score, ${A('ZUNIFORMTYPEIDENTIFIER')} uti,
      ${X('ZORIGINALFILENAME')} name, ${X('ZTIMEZONEOFFSET')} tz, ${X('ZORIGINALFILESIZE', '0')} size,
      ${X('ZIMPORTEDBYBUNDLEIDENTIFIER', X('ZCREATORBUNDLEID'))} bundle, ${X('ZIMPORTEDBYDISPLAYNAME')} appName,
      ${X('ZREVERSELOCATIONDATA')} place, ${E('ZCAMERAMODEL')} model
    FROM ${table} a
    LEFT JOIN ZADDITIONALASSETATTRIBUTES x ON x.ZASSET = a.Z_PK
    LEFT JOIN ZEXTENDEDATTRIBUTES e ON e.ZASSET = a.Z_PK
    WHERE a.ZFILENAME IS NOT NULL AND a.ZDIRECTORY IS NOT NULL
    GROUP BY a.Z_PK ORDER BY a.ZDATECREATED DESC, a.Z_PK DESC`).all() as Row[];

  step('Finding files', 0, 1);
  const files: Files = { edited: {}, live: {}, poster: {}, editedLive: {} };
  const dirs = [...new Set(rows.map((r) => r.dir as string))];
  const present = new Map<string, Map<string, string>>();
  const edits = new Map<string, Set<string>>();
  const posters = new Map<string, Set<string>>();
  let scanned = 0;
  await each(dirs, async (dir) => {
    const [own, mut, v2] = await Promise.all([
      names(path.join(root, dir)), names(path.join(root, 'PhotoData/Mutations', dir)), names(path.join(root, 'PhotoData/Thumbnails/V2', dir)),
    ]);
    present.set(dir, new Map(own.filter((f) => f.isFile()).map((f) => [f.name.toLowerCase(), f.name])));
    edits.set(dir, new Set(mut.filter((f) => f.isDirectory()).map((f) => f.name.toLowerCase())));
    posters.set(dir, new Set(v2.filter((f) => f.isDirectory()).map((f) => f.name.toLowerCase())));
    if (++scanned % 25 === 0) step('Finding files', scanned, dirs.length);
  });

  const assets: Asset[] = [];
  const localTz = -new Date().getTimezoneOffset() * 60;
  for (const r of rows) {
    const video = r.kind === 1, live = !video && (r.sub === 2 || r.style === 3);
    const ext = path.extname(r.file), stem = r.file.slice(0, r.file.length - ext.length);
    const here = present.get(r.dir)!;
    const types: MediaType[] = [];
    if (video) types.push('video');
    if (r.front === 1) types.push('selfie');
    if (live) types.push('live');
    if (!video && r.depth === 1) types.push('portrait');
    if (video && r.depth === 2) types.push('cinematic');
    if (!video && r.sub === 1) types.push('panorama');
    if (!video && r.sub === 10) types.push('screenshot');
    if (r.sub === 101) types.push('slomo');
    if (r.sub === 102) types.push('timelapse');
    if (r.sub === 103) types.push('recording');
    if (r.uti === 'com.compuserve.gif' || r.style === 2) types.push('animated');
    if (/raw-image|dng/i.test(r.uti ?? '')) types.push('raw');
    const place = r.place ? readPlace(r.place) : null;
    const located = r.lat != null && r.lat > -180 && !(r.lat === 0 && r.lon === 0);
    const real = (r.created ?? 0) + APPLE_EPOCH;
    const app = r.bundle && !SYSTEM_SOURCES.has(r.bundle) ? (APPS[r.bundle] ?? r.appName ?? null) : null;
    assets.push({
      id: r.id, uuid: r.uuid, name: r.name || r.file, path: `${r.dir}/${here.get(r.file.toLowerCase()) ?? r.file}`,
      t: Math.round((real + (r.tz ?? localTz)) * 1000), added: Math.round(((r.added ?? r.created ?? 0) + APPLE_EPOCH) * 1000),
      w: r.w, h: r.h, dur: r.dur ?? 0, video, fav: r.fav === 1, hidden: r.hidden === 1, trashed: r.trashed === 1,
      edited: false, live, types, lat: located ? r.lat : null, lon: located ? r.lon : null,
      city: place?.city ?? place?.state ?? null, country: place?.country ?? null, app, size: r.size ?? 0,
      tiny: r.tiny ?? -1, score: r.score ?? 0, missing: !here.has(r.file.toLowerCase()),
    });
    if (live) {
      const mov = here.get(`${stem}.mov`.toLowerCase());
      if (mov) files.live[r.id] = `${r.dir}/${mov}`;
      else assets[assets.length - 1].live = false;
    }
    if (posters.get(r.dir)!.has(r.file.toLowerCase())) files.poster[r.id] = `PhotoData/Thumbnails/V2/${r.dir}/${r.file}`;
  }

  // Resolve the edited render for each asset that has a Mutations folder.
  const mutated = assets.filter((a) => {
    const { dir, base } = path.posix.parse(a.path);
    return edits.get(dir)?.has(base.replace(/\.[^.]+$/, '').toLowerCase());
  });
  scanned = 0;
  await each(mutated, async (a) => {
    const p = path.posix.parse(a.path);
    const dir = `PhotoData/Mutations/${p.dir}/${p.name}/Adjustments`;
    for (const f of await names(path.join(root, dir))) {
      const m = /^FullSizeRender\.(heic|jpe?g|png|mov|mp4)$/i.exec(f.name);
      if (!m) continue;
      const isVideo = /mov|mp4/i.test(m[1]);
      if (isVideo === a.video) { files.edited[a.id] = `${dir}/${f.name}`; a.edited = true; }
      else if (isVideo && a.live) files.editedLive[a.id] = `${dir}/${f.name}`;
    }
    if (++scanned % 100 === 0) step('Finding edits', scanned, mutated.length);
  });

  step('Reading albums, people and memories');
  const known = new Map(assets.map((a) => [a.id, a]));
  const albums: Album[] = [];
  const albumJoin = joinTable(d, /^Z_\d+ASSETS$/, /^Z_\d+ALBUMS$/, /^Z_\d+ASSETS$/);
  if (albumJoin) {
    const members = new Map<number, number[]>();
    const order = [...columns(d, albumJoin.table)].find((c) => /^Z_FOK_/.test(c));
    for (const r of d.prepare(`SELECT ${albumJoin.a} a, ${albumJoin.b} b FROM ${albumJoin.table} ORDER BY ${order ?? albumJoin.b}`).all() as Row[]) {
      if (known.has(r.b)) (members.get(r.a) ?? members.set(r.a, []).get(r.a)!).push(r.b);
    }
    for (const r of d.prepare(`SELECT Z_PK id, ZTITLE title FROM ZGENERICALBUM WHERE ZKIND = 2 AND ZTITLE IS NOT NULL
        ${columns(d, 'ZGENERICALBUM').has('ZTRASHEDSTATE') ? 'AND IFNULL(ZTRASHEDSTATE,0) = 0' : ''} ORDER BY ZTITLE COLLATE NOCASE`).all() as Row[]) {
      albums.push({ id: r.id, title: r.title, assets: members.get(r.id) ?? [] });
    }
  }

  const people: Person[] = [];
  const faces: Record<number, Face> = {};
  const fc = columns(d, 'ZDETECTEDFACE'), pc = columns(d, 'ZPERSON');
  if (fc.size && pc.size) {
    const fPerson = fc.has('ZPERSONFORFACE') ? 'ZPERSONFORFACE' : 'ZPERSON';
    const fAsset = fc.has('ZASSETFORFACE') ? 'ZASSETFORFACE' : 'ZASSET';
    const seen = new Map<number, Set<number>>();
    for (const r of d.prepare(`SELECT ${fPerson} p, ${fAsset} a FROM ZDETECTEDFACE WHERE ${fPerson} IS NOT NULL AND ${fAsset} IS NOT NULL`).all() as Row[]) {
      if (known.has(r.a)) (seen.get(r.p) ?? seen.set(r.p, new Set()).get(r.p)!).add(r.a);
    }
    const P = (c: string, or = '0') => (pc.has(c) ? `p.${c}` : or);
    for (const r of d.prepare(`SELECT p.Z_PK id, ${P('ZPERSONUUID', 'p.Z_PK')} uuid, ${P('ZFULLNAME', 'NULL')} name, ${P('ZDISPLAYNAME', 'NULL')} display,
        ${P('ZVERIFIEDTYPE')} verified, ${P('ZDETECTIONTYPE', '1')} detection,
        f.${fAsset} fa, f.ZCENTERX x, f.ZCENTERY y, f.ZSIZE size, f.ZSOURCEWIDTH sw, f.ZSOURCEHEIGHT sh
        FROM ZPERSON p LEFT JOIN ZDETECTEDFACE f ON f.Z_PK = p.ZKEYFACE
        WHERE ${P('ZMERGETARGETPERSON', 'NULL')} IS NULL AND ${P('ZVERIFIEDTYPE')} >= 0`).all() as Row[]) {
      const own = seen.get(r.id);
      if (!own) continue;
      const confirmed = r.verified > 0 || !!r.name;
      if (!confirmed && own.size < 15) continue;
      people.push({ id: r.id, uuid: String(r.uuid), name: r.name || r.display || null, pet: r.detection > 1, confirmed, assets: [...own] });
      if (r.fa != null && known.has(r.fa) && r.size > 0) faces[r.id] = { asset: r.fa, x: r.x, y: r.y, size: r.size, sw: r.sw, sh: r.sh };
    }
    people.sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.assets.length - a.assets.length);
  }

  const memories: Memory[] = [];
  const mem = joinTable(d, /MEMORIESBEINGCURATEDASSETS$/, /MEMORIESBEINGCURATEDASSETS$/, /CURATEDASSETS$/);
  const extended = joinTable(d, /MEMORIESBEINGEXTENDEDCURATEDASSETS$/, /MEMORIESBEINGEXTENDEDCURATEDASSETS$/, /^Z_\d+EXTENDEDCURATEDASSETS$/);
  for (const j of [extended, mem]) {
    if (!j || memories.length) continue;
    const members = new Map<number, number[]>();
    const memCol = j.a, assetCol = [...columns(d, j.table)].find((c) => c !== memCol)!;
    for (const r of d.prepare(`SELECT ${memCol} m, ${assetCol} a FROM ${j.table}`).all() as Row[]) {
      if (known.has(r.a)) (members.get(r.m) ?? members.set(r.m, []).get(r.m)!).push(r.a);
    }
    const used = new Set<string>();
    for (const r of d.prepare('SELECT Z_PK id, ZTITLE title, ZSUBTITLE subtitle, ZKEYASSET k, ZREJECTED rejected FROM ZMEMORY ORDER BY ZCREATIONDATE DESC').all() as Row[]) {
      const list = (members.get(r.id) ?? []).map((id) => known.get(id)!).filter((a) => !a.hidden && !a.trashed && !a.missing).sort((a, b) => a.t - b.t);
      if (r.rejected === 1 || list.length < 4) continue;
      const first = PLAIN.format(list[0].t), last = PLAIN.format(list[list.length - 1].t);
      const span = first === last ? first : `${first} to ${last}`;
      // Unfinished memories store an internal graph key instead of a title.
      const usable = r.title && !r.title.includes('|');
      const cities = list.map((a) => a.city).filter(Boolean) as string[];
      const city = cities.sort((x, y) => cities.filter((c) => c === y).length - cities.filter((c) => c === x).length)[0];
      const title = usable ? String(r.title).replace(/\s*\n\s*/g, ' ').trim() : (city ?? `${MONTH.format(list[0].t)} ${new Date(list[0].t).getUTCFullYear()}`);
      const subtitle = usable && r.subtitle ? r.subtitle : span;
      const key = `${title}|${subtitle}`;
      if (used.has(key)) continue;
      used.add(key);
      const keyAsset = known.get(r.k);
      memories.push({ id: r.id, title, subtitle, assets: list.map((a) => a.id), key: keyAsset && !keyAsset.hidden && !keyAsset.trashed && !keyAsset.missing ? r.k : null });
    }
  }

  const dayPlaces: Record<string, string> = {};
  if (ac.has('ZMOMENT') && columns(d, 'ZMOMENT').has('ZTITLE')) {
    const titles = new Map((d.prepare('SELECT Z_PK id, ZTITLE title FROM ZMOMENT WHERE ZTITLE IS NOT NULL').all() as Row[]).map((r) => [r.id, r.title as string]));
    for (const r of d.prepare(`SELECT Z_PK id, ZMOMENT m FROM ${table} WHERE ZMOMENT IS NOT NULL`).all() as Row[]) {
      const title = titles.get(r.m), a = known.get(r.id);
      if (title && a && !a.hidden) dayPlaces[dayKey(a.t)] ??= title;
    }
  }

  return {
    manifest: {
      root, assets, albums, people, memories, dayPlaces,
      hiddenCount: assets.filter((a) => a.hidden && !a.trashed).length,
      hasSearchIndex: fs.existsSync(path.join(root, 'PhotoData/Caches/search/psi.sqlite')),
    },
    files, faces,
  };
}

