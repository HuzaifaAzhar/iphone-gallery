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

// ---------------------------------------------------------------- search

/** Apple's on-device search index. Category numbers were identified by comparing counts with Photos.sqlite. */
const KINDS: Record<number, string> = {
  1: 'Place', 2: 'Street', 3: 'Area', 5: 'City', 6: 'Area', 7: 'Region', 10: 'State', 12: 'Country',
  1005: 'Nature', 1103: 'Holiday', 1104: 'Season', 1203: 'Text in photo', 1500: 'Scene', 1600: 'Event', 1700: 'Business', 1701: 'Business type',
  2300: 'Camera', 2500: 'Sound', 2600: 'Action',
};
const SYNONYMS: Record<number, number> = { 1006: 1005, 1501: 1500, 1601: 1600, 2601: 2600 };
const TYPE_WORDS: Record<MediaType, string> = {
  video: 'Videos', selfie: 'Selfies', live: 'Live Photos', portrait: 'Portraits', panorama: 'Panoramas', timelapse: 'Time-lapse', slomo: 'Slo-mo',
  cinematic: 'Cinematic', screenshot: 'Screenshots', recording: 'Screen recordings', animated: 'Animated', raw: 'RAW',
};
const PRIORITY = ['Person', 'Pet', 'City', 'Country', 'Album', 'Year', 'Month', 'Type', 'App', 'Scene', 'Event', 'Holiday', 'Business', 'State', 'Region', 'Place', 'Area', 'Street', 'Season', 'Nature', 'Action', 'Sound', 'Camera', 'Text in photo'];

export const normalize = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

interface Group { label: string; kind: string; norm: string; members: Int32Array; }
class SearchIndex {
  groups: Group[] = [];
  private visible: Uint8Array;
  constructor(private assets: Asset[]) { this.visible = Uint8Array.from(assets, (a) => (a.hidden || a.trashed ? 0 : 1)); }

  add(kind: string, label: string, members: Int32Array, synonyms = '') {
    if (members.length) this.groups.push({ kind, label, norm: ` ${normalize(label)} ${synonyms}`, members });
  }

  private matches(token: string) {
    // A single letter would match half the library, so it has to be a whole word.
    const needle = token.length > 1 ? ` ${token}` : ` ${token} `;
    const out: number[] = [];
    for (let i = 0; i < this.groups.length; i++) if (this.groups[i].norm.includes(needle)) out.push(i);
    return out;
  }

  query({ text, chips }: SearchQuery): SearchResult {
    const tokens = normalize(text).split(' ').filter(Boolean).slice(0, 8);
    if (!tokens.length && !chips.length) return { ids: [], suggestions: [] };
    let hit = this.visible;
    const and = (groups: number[]) => {
      const next = new Uint8Array(this.assets.length);
      for (const g of groups) for (const i of this.groups[g]?.members ?? []) next[i] = hit[i];
      hit = next;
    };
    for (const c of chips) and([c]);
    const base = hit;
    for (const t of tokens) and(this.matches(t));
    const ids: number[] = [];
    for (let i = 0; i < hit.length; i++) if (hit[i]) ids.push(this.assets[i].id);

    const suggestions: SearchHit[] = [];
    if (tokens.length) {
      const phrase = ` ${tokens.join(' ')}`, taken = new Set<string>();
      for (let gid = 0; gid < this.groups.length; gid++) {
        const g = this.groups[gid];
        if (g.kind === 'File' || chips.includes(gid) || !g.norm.includes(phrase)) continue;
        let count = 0;
        for (const i of g.members) count += base[i];
        const key = `${g.kind}|${g.label.toLowerCase()}`;
        if (!count || taken.has(key)) continue;
        taken.add(key);
        suggestions.push({ gid, label: g.label, kind: g.kind, count });
      }
      const starts = (h: SearchHit) => Number(normalize(h.label).startsWith(tokens.join(' ')));
      suggestions.sort((a, b) => starts(b) - starts(a) || PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind) || b.count - a.count);
    }
    return { ids, suggestions: suggestions.slice(0, 10) };
  }
}

/** Splits a UUID into the two little-endian 64 bit halves the search index stores. */
export function uuidHalves(uuid: string): [bigint, bigint] {
  const b = Buffer.from(uuid.replaceAll('-', ''), 'hex');
  return [b.readBigInt64LE(0), b.readBigInt64LE(8)];
}

let psi: DatabaseSync | null = null;
async function buildIndex(cacheDir: string, personNames: Record<string, string>): Promise<SearchIndex> {
  const { assets, people, albums } = loaded!.manifest;
  const ix = new SearchIndex(assets);
  const pos = new Map(assets.map((a, i) => [a.id, i]));
  const own = new Map<string, { kind: string; label: string; members: number[]; extra: string }>();
  const put = (kind: string, label: string | null, i: number, extra = '') => {
    if (!label) return;
    const key = `${kind}|${label}`;
    (own.get(key) ?? own.set(key, { kind, label, members: [], extra }).get(key)!).members.push(i);
  };
  assets.forEach((a, i) => {
    const d = new Date(a.t);
    put('Year', String(d.getUTCFullYear()), i);
    put('Month', MONTH.format(a.t), i);
    put('City', a.city, i);
    put('Country', a.country, i);
    put('App', a.app, i);
    for (const t of a.types) put('Type', TYPE_WORDS[t], i);
    if (!a.video) put('Type', 'Photos', i);
    if (a.fav) put('Type', 'Favorites', i, 'favourites ');
    put('File', a.name, i, `${a.path.split('/').pop()!.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `);
  });
  for (const g of own.values()) ix.add(g.kind, g.label, Int32Array.from(g.members), g.extra);
  for (const p of people) {
    const name = personNames[p.uuid] ?? p.name;
    if (name) ix.add(p.pet ? 'Pet' : 'Person', name, Int32Array.from(p.assets, (id) => pos.get(id)!));
  }
  for (const a of albums) ix.add('Album', a.title, Int32Array.from(a.assets, (id) => pos.get(id)!));

  const file = path.join(media, 'PhotoData/Caches/search/psi.sqlite');
  if (fs.existsSync(file)) {
    try {
      psi ??= await openReadOnly(file, cacheDir);
      const byUuid = new Map(assets.map((a, i) => [uuidHalves(a.uuid).join(), i]));
      const local = new Map<number, number>();
      const st = psi.prepare('SELECT rowid id, uuid_0 a, uuid_1 b FROM assets');
      st.setReadBigInts(true);
      for (const r of st.all() as Row[]) { const i = byUuid.get(`${r.a},${r.b}`); if (i !== undefined) local.set(Number(r.id), i); }
      const members = new Map<number, number[]>();
      for (const r of psi.prepare('SELECT groupid g, assetid a FROM ga').iterate() as Iterable<Row>) {
        const i = local.get(r.a);
        if (i !== undefined) (members.get(r.g) ?? members.set(r.g, []).get(r.g)!).push(i);
      }
      const groups = psi.prepare('SELECT rowid id, category c, owning_groupid o, content_string s FROM groups').all() as Row[];
      const extra = new Map<number, string>();
      for (const g of groups) if (SYNONYMS[g.c]) extra.set(g.o, `${extra.get(g.o) ?? ''}${normalize(g.s ?? '')} `);
      const have = new Set(ix.groups.filter((g) => g.kind === 'City' || g.kind === 'Country').map((g) => `${g.kind}|${g.label}`));
      for (const g of groups) {
        const kind = KINDS[g.c], label = String(g.s ?? '').replace(/\0/g, '').trim();
        if (!kind || !label || have.has(`${kind}|${label}`)) continue;
        ix.add(kind, label, Int32Array.from(members.get(g.id) ?? []), extra.get(g.id));
      }
    } catch (e) {
      console.error('Search index could not be read:', e);
    }
  }
  return ix;
}

// ---------------------------------------------------------------- methods

let cache = '';
let nameOverrides: Record<string, string> = {};
let indexing: Promise<SearchIndex> | null = null;
const getIndex = async () => (index ??= await (indexing ??= buildIndex(cache, nameOverrides)));

serve({
  async open(root: string, cacheDir: string, personNames: Record<string, string>, rescan: boolean) {
    media = root; cache = cacheDir; nameOverrides = personNames;
    index = null; indexing = null;
    db?.close(); psi?.close(); db = null; psi = null;
    await fsp.mkdir(cacheDir, { recursive: true });
    const file = path.join(root, 'PhotoData/Photos.sqlite');
    const st = await fsp.stat(file);
    const sig = `${CACHE_VERSION}:${root}:${st.size}:${Math.round(st.mtimeMs)}`;
    const cached = path.join(cacheDir, 'library.json');
    loaded = null;
    if (!rescan) {
      try {
        step('Opening library');
        const j = JSON.parse(await fsp.readFile(cached, 'utf8'));
        if (j.sig === sig) loaded = j.loaded;
      } catch { /* no usable cache: build it */ }
    }
    db = await openReadOnly(file, cacheDir);
    if (!loaded) {
      loaded = await build(db, root);
      await fsp.writeFile(cached + '.tmp', JSON.stringify({ sig, loaded }));
      await fsp.rename(cached + '.tmp', cached);
    }
    byId = new Map(loaded.manifest.assets.map((a) => [a.id, a]));
    return loaded;
  },

  async search(q: SearchQuery) { return (await getIndex()).query(q); },
  async warm() { await getIndex(); },
  setNames(n: Record<string, string>) { nameOverrides = n; index = null; indexing = null; },

  async details(id: number): Promise<Details> {
    const a = byId.get(id);
    if (!a || !db || !loaded) throw new Error('Unknown photo');
    const e = (db.prepare('SELECT * FROM ZEXTENDEDATTRIBUTES WHERE ZASSET = ?').get(id) ?? {}) as Row;
    const x = (db.prepare('SELECT * FROM ZADDITIONALASSETATTRIBUTES WHERE ZASSET = ?').get(id) ?? {}) as Row;
    const cap = db.prepare('SELECT ZLONGDESCRIPTION s FROM ZASSETDESCRIPTION WHERE ZASSETATTRIBUTES = ?').get(x.Z_PK ?? -1) as Row | undefined;
    const kw = joinTable(db, /^Z_\d+KEYWORDS$/, /ASSETATTRIBUTES$/, /^Z_\d+KEYWORDS$/);
    const keywords = kw ? (db.prepare(`SELECT k.ZTITLE s FROM ${kw.table} j JOIN ZKEYWORD k ON k.Z_PK = j.${kw.b} WHERE j.${kw.a} = ?`).all(x.Z_PK ?? -1) as Row[]).map((r) => r.s) : [];
    const scenes: string[] = [], text: string[] = [];
    if (psi) {
      const [u0, u1] = uuidHalves(a.uuid);
      const own = psi.prepare(`SELECT g.category c, g.content_string s FROM ga JOIN groups g ON g.rowid = ga.groupid
        WHERE ga.assetid = (SELECT rowid FROM assets WHERE uuid_0 = ? AND uuid_1 = ?) AND g.category IN (1203, 1500) ORDER BY g.rowid`).all(u0, u1) as Row[];
      for (const r of own) (r.c === 1500 ? scenes : text).push(String(r.s).replace(/\0/g, ''));
    }
    const st = await fsp.stat(path.join(media, a.path)).catch(() => null);
    const m = loaded.manifest;
    return {
      file: path.normalize(path.join(media, a.path)),
      editedFile: loaded.files.edited[id] ? path.normalize(path.join(media, loaded.files.edited[id])) : null,
      size: st?.size ?? a.size, caption: cap?.s || null,
      address: x.ZREVERSELOCATIONDATA ? readPlace(x.ZREVERSELOCATIONDATA)?.address ?? null : null,
      camera: e.ZCAMERAMODEL ? (String(e.ZCAMERAMODEL).startsWith(e.ZCAMERAMAKE) || e.ZCAMERAMAKE === 'Apple' ? e.ZCAMERAMODEL : [e.ZCAMERAMAKE, e.ZCAMERAMODEL].filter(Boolean).join(' ')) : null,
      lens: e.ZLENSMODEL ?? null, aperture: e.ZAPERTURE || null, shutter: e.ZSHUTTERSPEED || null, iso: e.ZISO || null,
      focal: e.ZFOCALLENGTH || null, focal35: e.ZFOCALLENGTHIN35MM || null, flash: e.ZFLASHFIRED == null ? null : e.ZFLASHFIRED === 1,
      fps: e.ZFPS || null, codec: e.ZCODEC ?? null, bitrate: e.ZBITRATE || null,
      people: m.people.filter((p) => p.assets.includes(id)).map((p) => p.id),
      albums: m.albums.filter((p) => p.assets.includes(id)).map((p) => p.id),
      keywords, scenes, text,
    };
  },

  /** Same size and same bytes at the start and end: a full read of every candidate is not worth it on a hard disk. */
  async duplicates(): Promise<number[][]> {
    const bySize = new Map<string, Asset[]>();
    for (const a of loaded!.manifest.assets) {
      if (a.hidden || a.trashed || a.missing || !a.size) continue;
      const k = `${a.size}`;
      (bySize.get(k) ?? bySize.set(k, []).get(k)!).push(a);
    }
    const candidates = [...bySize.values()].filter((g) => g.length > 1).flat();
    const groups = new Map<string, number[]>();
    let n = 0;
    await each(candidates, async (a) => {
      try {
        const fh = await fsp.open(path.join(media, a.path), 'r');
        try {
          const { size } = await fh.stat();
          const buf = Buffer.alloc(Math.min(size, 65536) * 2);
          await fh.read(buf, 0, buf.length / 2, 0);
          await fh.read(buf, buf.length / 2, buf.length / 2, Math.max(0, size - buf.length / 2));
          const k = `${size}:${createHash('sha1').update(buf).digest('hex')}`;
          (groups.get(k) ?? groups.set(k, []).get(k)!).push(a.id);
        } finally { await fh.close(); }
      } catch { /* unreadable file: not a duplicate we can prove */ }
      if (++n % 50 === 0) step('Comparing files', n, candidates.length);
    }, 6);
    return [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  },
});
