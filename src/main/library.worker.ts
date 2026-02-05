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

