// Builds an invented iPhone library: drawn landscapes, made-up names, no personal data.
// Usage: node test/fixture.mjs <folder> [photo count]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';

const SAMPLES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'samples');
const EPOCH = 978307200;
export const FACE = { x: 0.3, y: 0.72, size: 0.16 };

const PLACES = [['Port Ellery', 'Novaria', 44.1, -63.2], ['Stonebridge', 'Novaria', 44.9, -62.1], ['Valmora', 'Estany', 41.4, 2.2], ['Kestrel Bay', 'Aurelia', -36.8, 174.8]];
const PALETTES = [['#f6c98b', '#7a5d8f', '#2d3a52'], ['#bfe0ee', '#5f93a8', '#29505c'], ['#f2a08b', '#a04d63', '#3b2440'], ['#dfe9c9', '#7ea16b', '#33513b'], ['#c7c9ea', '#6d6fae', '#282a55']];

function scene(i, w, h) {
  const [sky, mid, near] = PALETTES[i % PALETTES.length], r = (n) => ((Math.sin(i * 127.1 + n * 311.7) * 43758.5453) % 1 + 1) % 1;
  const hill = (base, amp, k) => `M0,${h} L0,${h * base} C${w * 0.25},${h * (base - amp * r(k))} ${w * 0.4},${h * (base + amp * r(k + 1))} ${w * 0.6},${h * (base - amp * r(k + 2))} S${w * 0.9},${h * base} ${w},${h * (base - amp * r(k + 3))} L${w},${h} Z`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${mid}"/><stop offset=".6" stop-color="${sky}"/></linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#s)"/><circle cx="${w * (0.2 + 0.6 * r(9))}" cy="${h * (0.2 + 0.25 * r(8))}" r="${Math.min(w, h) * 0.09}" fill="#fff6dd"/>
    <path d="${hill(0.62, 0.22, 1)}" fill="${mid}"/><path d="${hill(0.8, 0.16, 5)}" fill="${near}"/></svg>`);
}
/** A portrait whose "face" is a plain disc at a known spot (y measured from the bottom, as Apple does). */
const portrait = (w, h) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#5c7f8a"/><circle cx="${w * FACE.x}" cy="${h * (1 - FACE.y)}" r="${(FACE.size * Math.max(w, h)) / 2}" fill="#e8b890"/></svg>`);

/** Flat ASTC blocks ("void extent"), one colour per 4x4 pixels: a legal texture with no encoder needed. */
function astc(rgb) {
  const out = Buffer.alloc(31 * 32 * 16);
  for (let b = 0; b < 31 * 32; b++) {
    const o = b * 16, p = Math.min(b, 31 * 31 - 1) * 3;
    out.set([0xfc, 0xfd, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], o);
    for (let c = 0; c < 3; c++) out.writeUInt16LE(rgb[p + c] * 257, o + 8 + c * 2);
    out.writeUInt16LE(0xffff, o + 14);
  }
  return out;
}

/** The smallest DNG shape the app relies on: one directory with a JPEG preview and an orientation. */
function dng(jpeg, w, h, orientation) {
  const tags = [[254, 4, 1], [256, 4, w], [257, 4, h], [259, 3, 7], [273, 4, 512], [274, 3, orientation], [279, 4, jpeg.length], [50706, 4, 0x401]];
  const head = Buffer.alloc(512);
  head.write('II*\0', 0, 'latin1'); head.writeUInt32LE(8, 4); head.writeUInt16LE(tags.length, 8);
  tags.forEach(([id, type, v], i) => { const o = 10 + i * 12; head.writeUInt16LE(id, o); head.writeUInt16LE(type, o + 2); head.writeUInt32LE(1, o + 4); if (type === 3) head.writeUInt16LE(v, o + 8); else head.writeUInt32LE(v, o + 8); });
  return Buffer.concat([head, jpeg]);
}

/** An archived reverse geocode, in the same binary plist layout Photos stores. */
export function placeBlob(city, country) {
  const objs = [], add = (b) => objs.push(b) - 1;
  const str = (s) => add(Buffer.concat([Buffer.from(s.length < 15 ? [0x50 | s.length] : [0x5f, 0x10, s.length]), Buffer.from(s, 'latin1')]));
  const uid = (n) => add(Buffer.from([0x80, n]));
  const dict = (o) => { const k = Object.keys(o).map(str), v = Object.values(o); return add(Buffer.from([0xd0 | k.length, ...k, ...v])); };
  const nul = str('$null'), root = dict({ addressString: uid(2), postalAddress: uid(3) }), addr = str(`${city}, ${country}`);
  const postal = dict({ _city: uid(4), _country: uid(5) }), c = str(city), n = str(country);
  const list = add(Buffer.from([0xa6, nul, root, addr, postal, c, n]));
  const top = dict({ $objects: list, $top: dict({ root: uid(1) }) });
  const body = Buffer.concat([Buffer.from('bplist00', 'latin1'), ...objs]), table = Buffer.alloc(objs.length * 2), trailer = Buffer.alloc(32);
  let at = 8;
  objs.forEach((b, i) => { table.writeUInt16BE(at, i * 2); at += b.length; });
  trailer[6] = 2; trailer[7] = 1;
  trailer.writeBigUInt64BE(BigInt(objs.length), 8); trailer.writeBigUInt64BE(BigInt(top), 16); trailer.writeBigUInt64BE(BigInt(body.length), 24);
  return Buffer.concat([body, table, trailer]);
}

export async function makeLibrary(root, total = 900) {
  await fsp.rm(root, { recursive: true, force: true });
  const dir = (d) => fs.mkdirSync(path.join(root, d), { recursive: true });
  ['DCIM/100APPLE', 'DCIM/101APPLE', 'PhotoData/Thumbnails/V2/DCIM/100APPLE', 'PhotoData/Caches/search', 'PhotoData/Mutations/DCIM/100APPLE'].forEach(dir);
  const save = (rel, data) => fsp.writeFile(path.join(root, rel), data);

  // A pool of files; library rows beyond the pool point back into it, so a big library stays small on disk.
  const pool = [];
  const unique = Math.min(total, 120);
  for (let i = 0; i < unique; i++) {
    const n = String(i + 1).padStart(4, '0');
    const base = { dir: 'DCIM/100APPLE', kind: 0, sub: 0, style: 1, uti: 'public.jpeg', dur: 0, model: 'iPhone 15' };
    if (i % 12 === 3) { await fsp.copyFile(path.join(SAMPLES, 'quadrants.heic'), path.join(root, base.dir, `IMG_${n}.HEIC`)); pool.push({ ...base, file: `IMG_${n}.HEIC`, w: 1536, h: 2048, uti: 'public.heic', rgb: '#806040' }); continue; }
    if (i % 12 === 6) { await fsp.copyFile(path.join(SAMPLES, 'h264.mp4'), path.join(root, base.dir, `IMG_${n}.MP4`)); pool.push({ ...base, file: `IMG_${n}.MP4`, w: 640, h: 360, kind: 1, style: 4, dur: 3, uti: 'public.mpeg-4', rgb: '#805848' }); continue; }
    if (i % 12 === 9) { await fsp.copyFile(path.join(SAMPLES, 'hevc.mov'), path.join(root, base.dir, `IMG_${n}.MOV`)); pool.push({ ...base, file: `IMG_${n}.MOV`, w: 360, h: 640, kind: 1, style: 4, dur: 2, uti: 'com.apple.quicktime-movie', rgb: '#909850' }); continue; }
    const [w, h] = [[1200, 900], [900, 1200], [1600, 900], [1000, 1000]][i % 4];
    const svg = i === 0 ? portrait(w, h) : scene(i, w, h);
    if (i === 10) { await save(`${base.dir}/IMG_${n}.DNG`, dng(await sharp(svg).jpeg().toBuffer(), w, h, 6)); pool.push({ ...base, file: `IMG_${n}.DNG`, w: h, h: w, uti: 'com.adobe.raw-image', svg }); continue; }
    if (i % 12 === 7) { await save(`${base.dir}/IMG_${n}.PNG`, await sharp(svg).png().toBuffer()); pool.push({ ...base, file: `IMG_${n}.PNG`, w, h, sub: 10, uti: 'public.png', model: null, svg }); continue; }
    await save(`${base.dir}/IMG_${n}.JPG`, await sharp(svg).jpeg({ quality: 88 }).toBuffer());
    pool.push({ ...base, file: `IMG_${n}.JPG`, w, h, svg });
  }
  await fsp.copyFile(path.join(root, 'DCIM/100APPLE/IMG_0002.JPG'), path.join(root, 'DCIM/101APPLE/IMG_9001.JPG'));

  const db = new DatabaseSync(path.join(root, 'PhotoData/Photos.sqlite'));
  db.exec(`PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
    CREATE TABLE ZASSET(Z_PK INTEGER PRIMARY KEY, ZUUID, ZDIRECTORY, ZFILENAME, ZDATECREATED, ZADDEDDATE, ZWIDTH, ZHEIGHT, ZDURATION, ZKIND, ZKINDSUBTYPE, ZPLAYBACKSTYLE, ZFAVORITE, ZHIDDEN, ZTRASHEDSTATE, ZDEPTHTYPE, ZDERIVEDCAMERACAPTUREDEVICE, ZLATITUDE, ZLONGITUDE, ZTHUMBNAILINDEX, ZOVERALLAESTHETICSCORE, ZUNIFORMTYPEIDENTIFIER, ZMOMENT);
    CREATE TABLE ZADDITIONALASSETATTRIBUTES(Z_PK INTEGER PRIMARY KEY, ZASSET, ZORIGINALFILENAME, ZTIMEZONEOFFSET, ZORIGINALFILESIZE, ZIMPORTEDBYBUNDLEIDENTIFIER, ZIMPORTEDBYDISPLAYNAME, ZREVERSELOCATIONDATA);
    CREATE TABLE ZEXTENDEDATTRIBUTES(Z_PK INTEGER PRIMARY KEY, ZASSET, ZCAMERAMAKE, ZCAMERAMODEL, ZLENSMODEL, ZAPERTURE, ZSHUTTERSPEED, ZISO, ZFOCALLENGTH, ZFOCALLENGTHIN35MM, ZFLASHFIRED, ZFPS, ZCODEC, ZBITRATE);
    CREATE TABLE ZGENERICALBUM(Z_PK INTEGER PRIMARY KEY, ZKIND, ZTITLE, ZTRASHEDSTATE); CREATE TABLE Z_31ASSETS(Z_31ALBUMS, Z_3ASSETS, Z_FOK_3ASSETS);
    CREATE TABLE ZPERSON(Z_PK INTEGER PRIMARY KEY, ZPERSONUUID, ZFULLNAME, ZDISPLAYNAME, ZVERIFIEDTYPE, ZDETECTIONTYPE, ZKEYFACE, ZMERGETARGETPERSON);
    CREATE TABLE ZDETECTEDFACE(Z_PK INTEGER PRIMARY KEY, ZPERSONFORFACE, ZASSETFORFACE, ZCENTERX, ZCENTERY, ZSIZE, ZSOURCEWIDTH, ZSOURCEHEIGHT);
    CREATE TABLE ZMEMORY(Z_PK INTEGER PRIMARY KEY, ZTITLE, ZSUBTITLE, ZKEYASSET, ZREJECTED, ZCREATIONDATE); CREATE TABLE Z_3MEMORIESBEINGCURATEDASSETS(Z_3CURATEDASSETS, Z_44MEMORIESBEINGCURATEDASSETS);
    CREATE TABLE ZMOMENT(Z_PK INTEGER PRIMARY KEY, ZTITLE); CREATE TABLE ZASSETDESCRIPTION(Z_PK INTEGER PRIMARY KEY, ZASSETATTRIBUTES, ZLONGDESCRIPTION);
    CREATE TABLE ZKEYWORD(Z_PK INTEGER PRIMARY KEY, ZTITLE); CREATE TABLE Z_1KEYWORDS(Z_1ASSETATTRIBUTES, Z_40KEYWORDS);`);
  const insert = (t, row) => db.prepare(`INSERT INTO ${t}(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row));

  const mini = new Map();
  for (const [i, p] of pool.entries()) {
    const src = p.svg ? sharp(p.svg) : sharp({ create: { width: 31, height: 31, channels: 3, background: p.rgb } });
    mini.set(i, astc(await src.resize(31, 31, { fit: 'cover' }).removeAlpha().raw().toBuffer()));
  }
  const ithmb = fs.openSync(path.join(root, 'PhotoData/Thumbnails/3324.ithmb'), 'w');
  const uuids = [], hidden = [];
  db.exec('BEGIN');
  PLACES.forEach((p, i) => insert('ZMOMENT', { Z_PK: i + 1, ZTITLE: p[0] }));
  const last = Date.UTC(2025, 10, 20, 15, 30) / 1000 - EPOCH;
  for (let i = 0; i < total; i++) {
    const id = i + 1, p = pool[i % pool.length], uuid = randomUUID().toUpperCase();
    // Bursts of photos with long gaps, spread over about nine years.
    const span = 9 * 365 * 86400, when = last - span * Math.pow(i / total, 1.4) - (i % 7) * 1800;
    const place = i % 3 === 0 && p.kind === 0 ? PLACES[Math.floor(i / 40) % PLACES.length] : null;
    const isHidden = i % 50 === 25, app = i % 4 === 1 && p.kind === 0 && p.sub === 0 ? ['net.example.chatter', 'Chatter'] : [null, null];
    if (isHidden) hidden.push(id);
    uuids.push(uuid);
    const missing = i === 40;
    insert('ZASSET', { Z_PK: id, ZUUID: uuid, ZDIRECTORY: p.dir, ZFILENAME: missing ? 'IMG_LOST.JPG' : p.file, ZDATECREATED: when, ZADDEDDATE: when + 60, ZWIDTH: p.w, ZHEIGHT: p.h, ZDURATION: p.dur, ZKIND: p.kind,
      ZKINDSUBTYPE: i === 1 ? 2 : p.sub, ZPLAYBACKSTYLE: i === 1 ? 3 : p.style, ZFAVORITE: i % 23 === 4 ? 1 : 0, ZHIDDEN: isHidden ? 1 : 0, ZTRASHEDSTATE: i % 90 === 60 ? 1 : 0, ZDEPTHTYPE: i % 12 === 3 ? 1 : 0,
      ZDERIVEDCAMERACAPTUREDEVICE: i % 31 === 8 ? 1 : 0, ZLATITUDE: place ? place[2] + (i % 9) * 0.01 : -180, ZLONGITUDE: place ? place[3] + (i % 7) * 0.012 : -180, ZTHUMBNAILINDEX: i, ZOVERALLAESTHETICSCORE: ((i * 37) % 100) / 100, ZUNIFORMTYPEIDENTIFIER: p.uti, ZMOMENT: place ? PLACES.indexOf(place) + 1 : null });
    insert('ZADDITIONALASSETATTRIBUTES', { Z_PK: id, ZASSET: id, ZORIGINALFILENAME: p.file, ZTIMEZONEOFFSET: 3600, ZORIGINALFILESIZE: 100000 + i, ZIMPORTEDBYBUNDLEIDENTIFIER: app[0], ZIMPORTEDBYDISPLAYNAME: app[1], ZREVERSELOCATIONDATA: place ? placeBlob(place[0], place[1]) : null });
    insert('ZEXTENDEDATTRIBUTES', { Z_PK: id, ZASSET: id, ZCAMERAMAKE: 'Apple', ZCAMERAMODEL: app[0] ? null : p.model, ZLENSMODEL: 'iPhone 15 back camera 6.86mm f/1.78', ZAPERTURE: 1.78, ZSHUTTERSPEED: 0.008, ZISO: 80, ZFOCALLENGTH: 6.86, ZFOCALLENGTHIN35MM: 48, ZFLASHFIRED: 0, ZFPS: p.kind ? 30 : null, ZCODEC: p.file.endsWith('MOV') ? 'hvc1' : p.kind ? 'avc1' : null, ZBITRATE: null });
    const tail = Buffer.alloc(28);
    Buffer.from(uuid.replaceAll('-', ''), 'hex').copy(tail); tail.writeUInt32LE(124, 16); tail.writeUInt32LE(124, 20);
    fs.writeSync(ithmb, Buffer.concat([mini.get(i % pool.length), tail]));
  }
  fs.closeSync(ithmb);

  // One exact duplicate, one Live Photo, one edit.
  const dupId = total + 1, dupUuid = randomUUID().toUpperCase();
  insert('ZASSET', { Z_PK: dupId, ZUUID: dupUuid, ZDIRECTORY: 'DCIM/101APPLE', ZFILENAME: 'IMG_9001.JPG', ZDATECREATED: last - 5000, ZADDEDDATE: last, ZWIDTH: 900, ZHEIGHT: 1200, ZDURATION: 0, ZKIND: 0, ZKINDSUBTYPE: 0, ZPLAYBACKSTYLE: 1, ZFAVORITE: 0, ZHIDDEN: 0, ZTRASHEDSTATE: 0, ZDEPTHTYPE: 0, ZDERIVEDCAMERACAPTUREDEVICE: 0, ZLATITUDE: -180, ZLONGITUDE: -180, ZTHUMBNAILINDEX: -1, ZOVERALLAESTHETICSCORE: 0, ZUNIFORMTYPEIDENTIFIER: 'public.jpeg', ZMOMENT: null });
  insert('ZADDITIONALASSETATTRIBUTES', { Z_PK: dupId, ZASSET: dupId, ZORIGINALFILENAME: 'IMG_9001.JPG', ZTIMEZONEOFFSET: 3600, ZORIGINALFILESIZE: 100001, ZIMPORTEDBYBUNDLEIDENTIFIER: null, ZIMPORTEDBYDISPLAYNAME: null, ZREVERSELOCATIONDATA: null });
  // The rarer formats: a two-frame GIF and WebP, an AVIF and a TIFF, each red on the left and blue on the right.
  const half = (left, right) => sharp({ create: { width: 200, height: 120, channels: 3, background: left } }).composite([{ input: { create: { width: 100, height: 120, channels: 3, background: right } }, left: 100, top: 0 }]).png().toBuffer();
  const frames = [await half('#dc2828', '#2850dc'), await half('#28b446', '#f0d23c')], still = sharp(frames[0]), moving = () => sharp(frames, { join: { animated: true } });
  const extra = [['GIF', 'com.compuserve.gif', 2, await moving().gif({ delay: [80, 80] }).toBuffer()], ['WEBP', 'org.webmproject.webp', 2, await moving().webp({ delay: [80, 80], quality: 90 }).toBuffer()],
    ['AVIF', 'public.avif', 1, await still.clone().avif({ quality: 80 }).toBuffer()], ['TIFF', 'public.tiff', 1, await still.clone().tiff().toBuffer()]];
  const formats = {};
  for (const [k, [ext, uti, style, data]] of extra.entries()) {
    const id = dupId + 1 + k, file = `IMG_80${k}0.${ext}`;
    await save(`DCIM/101APPLE/${file}`, data);
    formats[ext] = id;
    insert('ZASSET', { Z_PK: id, ZUUID: randomUUID().toUpperCase(), ZDIRECTORY: 'DCIM/101APPLE', ZFILENAME: file, ZDATECREATED: last - 6000 - k, ZADDEDDATE: last, ZWIDTH: 200, ZHEIGHT: 120, ZDURATION: 0, ZKIND: 0, ZKINDSUBTYPE: 0, ZPLAYBACKSTYLE: style, ZFAVORITE: 0, ZHIDDEN: 0, ZTRASHEDSTATE: 0, ZDEPTHTYPE: 0, ZDERIVEDCAMERACAPTUREDEVICE: 0, ZLATITUDE: -180, ZLONGITUDE: -180, ZTHUMBNAILINDEX: -1, ZOVERALLAESTHETICSCORE: 0, ZUNIFORMTYPEIDENTIFIER: uti, ZMOMENT: null });
    insert('ZADDITIONALASSETATTRIBUTES', { Z_PK: id, ZASSET: id, ZORIGINALFILENAME: file, ZTIMEZONEOFFSET: 3600, ZORIGINALFILESIZE: data.length, ZIMPORTEDBYBUNDLEIDENTIFIER: null, ZIMPORTEDBYDISPLAYNAME: null, ZREVERSELOCATIONDATA: null });
  }
  await fsp.copyFile(path.join(SAMPLES, 'hevc.mov'), path.join(root, 'DCIM/100APPLE/IMG_0002.MOV'));
  dir('PhotoData/Mutations/DCIM/100APPLE/IMG_0003/Adjustments');
  await save('PhotoData/Mutations/DCIM/100APPLE/IMG_0003/Adjustments/FullSizeRender.jpg', await sharp(scene(2, 900, 900)).greyscale().jpeg().toBuffer());

  insert('ZGENERICALBUM', { Z_PK: 5, ZKIND: 2, ZTITLE: 'Coast walks', ZTRASHEDSTATE: 0 });
  for (let i = 1; i <= Math.min(80, total); i++) insert('Z_31ASSETS', { Z_31ALBUMS: 5, Z_3ASSETS: i, Z_FOK_3ASSETS: i });
  [['Mira Voss', 2, 1], [null, 1, 1], ['Biscuit', 1, 3]].forEach(([name, verified, detection], k) => {
    insert('ZPERSON', { Z_PK: k + 1, ZPERSONUUID: `P-${k}`, ZFULLNAME: name, ZDISPLAYNAME: name, ZVERIFIEDTYPE: verified, ZDETECTIONTYPE: detection, ZKEYFACE: k * 100 + 1, ZMERGETARGETPERSON: null });
    for (let j = 0; j < 30; j++) insert('ZDETECTEDFACE', { Z_PK: k * 100 + j + 1, ZPERSONFORFACE: k + 1, ZASSETFORFACE: j === 0 ? 1 : ((k + 1) * 11 + j * 13) % total + 1, ZCENTERX: FACE.x, ZCENTERY: FACE.y, ZSIZE: FACE.size, ZSOURCEWIDTH: 1200, ZSOURCEHEIGHT: 900 });
  });
  [['Weekend in Valmora', 'Spring 2024'], ['SingleMoment|PGGraphMomentNode|X', null], ['Best of the coast', 'Over the years']].forEach(([title, sub], k) => {
    insert('ZMEMORY', { Z_PK: k + 1, ZTITLE: title, ZSUBTITLE: sub, ZKEYASSET: k + 5, ZREJECTED: 0, ZCREATIONDATE: last - k });
    for (let j = 0; j < 14; j++) insert('Z_3MEMORIESBEINGCURATEDASSETS', { Z_3CURATEDASSETS: ((k * 40 + j * 2) % total) + 1, Z_44MEMORIESBEINGCURATEDASSETS: k + 1 });
  });
  insert('ZASSETDESCRIPTION', { Z_PK: 1, ZASSETATTRIBUTES: 2, ZLONGDESCRIPTION: 'Fog lifting off the harbour' });
  insert('ZKEYWORD', { Z_PK: 1, ZTITLE: 'harbour' }); insert('Z_1KEYWORDS', { Z_1ASSETATTRIBUTES: 2, Z_40KEYWORDS: 1 });
  db.exec('COMMIT'); db.close();

  const psi = new DatabaseSync(path.join(root, 'PhotoData/Caches/search/psi.sqlite'));
  psi.exec(`PRAGMA synchronous=OFF; CREATE TABLE assets(uuid_0 INT, uuid_1 INT); CREATE TABLE ga(groupid INT, assetid INT, PRIMARY KEY(groupid, assetid));
    CREATE TABLE groups(category INT2, owning_groupid INT, content_string TEXT); BEGIN;`);
  uuids.forEach((u) => { const b = Buffer.from(u.replaceAll('-', ''), 'hex'); psi.prepare('INSERT INTO assets VALUES(?,?)').run(b.readBigInt64LE(0), b.readBigInt64LE(8)); });
  const G = psi.prepare('INSERT INTO groups VALUES(?,?,?)'), J = psi.prepare('INSERT INTO ga VALUES(?,?)');
  [[1500, 'Mountain', 3], [1500, 'Beach', 5], [1203, 'Timetable', 7], [1700, 'Harbour Lane Bakery', 11]].forEach(([c, s, mod], k) => { G.run(c, 0, `${s}\0`); for (let i = 0; i < total; i += mod) J.run(k + 1, i + 1); });
  G.run(1501, 2, 'Seaside\0');
  psi.exec('COMMIT'); psi.close();
  return { hidden, uuids, dupId, total, formats };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t = Date.now();
  await makeLibrary(path.resolve(process.argv[2]), Number(process.argv[3] ?? 900));
  console.log(`Made a library of ${process.argv[3] ?? 900} in ${Date.now() - t} ms`);
}
