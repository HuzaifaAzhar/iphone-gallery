import { readFile } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';
// @ts-expect-error no type declarations are shipped
import libheif from 'libheif-js/wasm-bundle';
import { serve } from './rpc';

sharp.concurrency(1);
sharp.cache(false);
const heif = new libheif.HeifDecoder();

export type Kind = 'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | 'heic' | 'tiff' | 'unknown';

/** File extensions in an iPhone library are not always truthful, so go by content. */
export function sniff(b: Buffer): Kind {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  const s = b.toString('latin1', 0, 16);
  if (s.startsWith('GIF8')) return 'gif';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'webp';
  if (s.startsWith('II*\0') || s.startsWith('MM\0*')) return 'tiff';
  if (s.slice(4, 8) === 'ftyp') return s.slice(8, 12) === 'avif' ? 'avif' : 'heic';
  return 'unknown';
}

/** libheif hands back untagged pixels; without the profile, Display P3 photos would look washed out. */
export function attachIcc(jpeg: Buffer, icc?: Buffer | null): Buffer {
  if (!icc?.length) return jpeg;
  const MAX = 65519, parts: Buffer[] = [], count = Math.ceil(icc.length / MAX);
  for (let i = 0; i < count; i++) {
    const body = icc.subarray(i * MAX, (i + 1) * MAX);
    const head = Buffer.alloc(18);
    head.writeUInt16BE(0xffe2, 0);
    head.writeUInt16BE(body.length + 16, 2);
    head.write('ICC_PROFILE\0', 4, 'latin1');
    head[16] = i + 1;
    head[17] = count;
    parts.push(head, body);
  }
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  return Buffer.concat([jpeg.subarray(0, at), ...parts, jpeg.subarray(at)]);
}

interface Pixels { data: Buffer; w: number; h: number; icc: Buffer | null; }

async function decodeHeic(file: Buffer, small: boolean): Promise<Pixels> {
  const icc = (await sharp(file).metadata().catch(() => null))?.icc ?? null;
  let buf = file;
  if (small) {
    // The embedded preview is linked to the photo by a 'thmb' reference. Renaming that reference in our
    // in-memory copy makes libheif list the preview as an image of its own, ~50x faster than a full decode.
    const head = Math.min(file.length, 65536);
    let at = file.subarray(0, head).indexOf('thmb', 0, 'latin1');
    if (at > 0) {
      buf = Buffer.from(file);
      while (at > 0) { buf.write('xhmb', at, 'latin1'); at = buf.subarray(0, head).indexOf('thmb', at + 4, 'latin1'); }
    }
  }
  const images: any[] = heif.decode(buf);
  try {
    if (!images.length) throw new Error('No image in HEIC file');
    const area = (m: any) => m.get_width() * m.get_height();
    const primary = images.find((m) => m.is_primary()) ?? images[0];
    const previews = images.filter((m) => m !== primary && Math.min(m.get_width(), m.get_height()) >= 200
      && Math.abs(m.get_width() / m.get_height() - primary.get_width() / primary.get_height()) < 0.05);
    const pick = small && previews.length ? previews.sort((a, b) => area(a) - area(b))[0] : primary;
    const w = pick.get_width(), h = pick.get_height();
    const target = { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    await new Promise<void>((ok, no) => pick.display(target, (r: any) => (r ? ok() : no(new Error('HEIC decode failed')))));
    return { data: Buffer.from(target.data.buffer), w, h, icc };
  } finally {
    for (const m of images) m.free?.();
  }
}

/** DNG files carry a full-size JPEG preview; use that rather than developing the raw data. */
export function dngPreview(b: Buffer): { jpeg: Buffer; orientation: number } | null {
  const le = b[0] === 0x49;
  const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const queue = [u32(4)], seen = new Set<number>();
  let best: Buffer | null = null, bestWidth = 0, orientation = 1;
  while (queue.length) {
    const ifd = queue.shift()!;
    if (!ifd || seen.has(ifd) || ifd + 2 > b.length) continue;
    seen.add(ifd);
    const n = u16(ifd), tag: Record<number, number> = {};
    for (let i = 0; i < n; i++) {
      const o = ifd + 2 + i * 12, id = u16(o), type = u16(o + 2), count = u32(o + 4);
      if (id === 330) { for (let k = 0; k < count; k++) queue.push(count === 1 ? u32(o + 8) : u32(u32(o + 8) + k * 4)); continue; }
      if (count === 1) tag[id] = type === 3 ? u16(o + 8) : u32(o + 8);
    }
    if (seen.size === 1 && tag[274]) orientation = tag[274];
    if (tag[273] && tag[279] && b[tag[273]] === 0xff && b[tag[273] + 1] === 0xd8 && (tag[256] ?? 0) > bestWidth) {
      bestWidth = tag[256];
      best = b.subarray(tag[273], tag[273] + tag[279]);
    }
    queue.push(u32(ifd + 2 + n * 12));
  }
  return best && { jpeg: best, orientation };
}

function isDng(b: Buffer): boolean {
  const le = b[0] === 0x49, u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), ifd = le ? b.readUInt32LE(4) : b.readUInt32BE(4);
  for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === 50706) return true;
  return false;
}

const ORIENT: Record<number, [number, boolean]> = { 2: [0, true], 3: [180, false], 4: [180, true], 5: [270, true], 6: [90, false], 7: [90, true], 8: [270, false] };

/** Pixels from any supported photo, upright. Returns the profile to attach when sharp could not apply it. */
async function pipeline(file: Buffer, small: boolean): Promise<{ img: Sharp; w: number; h: number; icc: Buffer | null }> {
  const kind = sniff(file);
  if (kind === 'heic') {
    const p = await decodeHeic(file, small);
    return { img: sharp(p.data, { raw: { width: p.w, height: p.h, channels: 4 } }).removeAlpha(), w: p.w, h: p.h, icc: p.icc };
  }
  // DNG is a kind of TIFF, marked by a version tag. A plain TIFF goes to sharp below unless sharp can't read it.
  const preview = kind === 'tiff' && (isDng(file) || !(await sharp(file).metadata().catch(() => null))) ? dngPreview(file) : null;
  if (preview) {
    const m = await sharp(preview.jpeg).metadata();
    const [angle, flop] = ORIENT[preview.orientation] ?? [0, false];
    let img = sharp(preview.jpeg);
    if (angle) img = img.rotate(angle);
    if (flop) img = img.flop();
    const swap = angle % 180 !== 0;
    return { img, w: swap ? m.height! : m.width!, h: swap ? m.width! : m.height!, icc: null };
  }
  const m = await sharp(file).metadata();
  return { img: sharp(file, { failOn: 'none' }).autoOrient(), w: m.autoOrient.width, h: m.autoOrient.height, icc: null };
}

async function thumb(src: string | Uint8Array, size: number): Promise<Uint8Array> {
  const file = typeof src === 'string' ? await readFile(src) : Buffer.from(src);
  const { img, icc } = await pipeline(file, size <= 256);
  const jpeg = await img.resize({ width: size, height: size, fit: 'outside', withoutEnlargement: true })
    .flatten({ background: '#808080' }).jpeg({ quality: 80 }).toBuffer();
  return attachIcc(jpeg, icc);
}

/** Full-size JPEG for formats Chromium cannot show itself. */
async function full(src: string, quality = 92): Promise<Uint8Array> {
  const { img, icc } = await pipeline(await readFile(src), false);
  return attachIcc(await img.flatten({ background: '#ffffff' }).jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer(), icc);
}

/** Square crop around a face. Vision measures y from the bottom edge. */
async function face(src: string, cx: number, cy: number, size: number): Promise<Uint8Array> {
  const { img, w, h, icc } = await pipeline(await readFile(src), false);
  const upright = await img.raw().toBuffer({ resolveWithObject: true });
  const side = Math.round(Math.min(Math.max(size * Math.max(w, h) * 1.7, 64), w, h));
  const left = Math.round(Math.min(Math.max(cx * w - side / 2, 0), w - side));
  const top = Math.round(Math.min(Math.max((1 - cy) * h - side / 2, 0), h - side));
  const jpeg = await sharp(upright.data, { raw: { width: upright.info.width, height: upright.info.height, channels: upright.info.channels } })
    .extract({ left, top, width: side, height: side }).resize(240, 240).flatten().jpeg({ quality: 84 }).toBuffer();
  return attachIcc(jpeg, icc);
}

/** PNG for the clipboard, in sRGB because pasting apps rarely honour an embedded profile. */
async function png(src: string): Promise<Uint8Array> {
  return sharp(await full(src, 95)).png({ compressionLevel: 2 }).toBuffer();
}

async function kind(src: string): Promise<Kind> { return sniff(await readFile(src)); }

serve({ thumb, full, face, png, kind });
