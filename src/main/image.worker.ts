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

