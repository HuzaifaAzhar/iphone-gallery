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

