import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { decode_astc } from 'texture2ddecoder-wasm';

/**
 * Apple's 3324.ithmb: one fixed-size record per asset, indexed by ZTHUMBNAILINDEX.
 * Each record is a 124x124 square stored as 31x32 ASTC 4x4 blocks, then a 28 byte tail
 * holding the asset UUID, width and height. The UUID lets us reject a stale record.
 */
const FORMAT = '3324.ithmb';
const SIDE = 124, ROWS = 128, RECORD = SIDE * ROWS + 28;
const PER_CHUNK = 64, MAX_CHUNKS = 48;

export class TinyThumbs {
  private chunks = new Map<number, Promise<Buffer>>();
  private constructor(private fh: FileHandle) {}

  static async open(media: string): Promise<TinyThumbs | null> {
    try { return new TinyThumbs(await open(path.join(media, 'PhotoData/Thumbnails', FORMAT), 'r')); } catch { return null; }
  }

  close() { return this.fh.close(); }

  private chunk(n: number): Promise<Buffer> {
    let c = this.chunks.get(n);
    if (c) this.chunks.delete(n);
    else {
      c = (async () => {
        const buf = Buffer.alloc(RECORD * PER_CHUNK);
        const { bytesRead } = await this.fh.read(buf, 0, buf.length, n * buf.length);
        return buf.subarray(0, bytesRead);
      })();
      c.catch(() => this.chunks.delete(n));
      if (this.chunks.size >= MAX_CHUNKS) this.chunks.delete(this.chunks.keys().next().value!);
    }
    this.chunks.set(n, c);
    return c;
  }

  /** Raw record if it exists and belongs to this asset. */
  async record(index: number, uuid: string): Promise<Buffer | null> {
    if (index < 0) return null;
    const chunk = await this.chunk(Math.floor(index / PER_CHUNK));
    const at = (index % PER_CHUNK) * RECORD;
    if (at + RECORD > chunk.length) return null;
    const rec = chunk.subarray(at, at + RECORD);
    const tail = RECORD - 28;
    if (rec.toString('hex', tail, tail + 16) !== uuid.replaceAll('-', '').toLowerCase()) return null;
    if (rec.readUInt32LE(tail + 16) !== SIDE || rec.readUInt32LE(tail + 20) !== SIDE) return null;
    return rec;
  }

  /** The thumbnail as a BMP: no compression step, and Chromium reads it directly. */
  async bmp(index: number, uuid: string): Promise<Buffer | null> {
    const rec = await this.record(index, uuid);
    if (!rec) return null;
    const bgra = await decode_astc(new Uint8Array(rec.subarray(0, SIDE * ROWS)), SIDE, ROWS, 4, 4);
    if (!bgra) return null;
    const pixels = SIDE * SIDE * 4;
    const out = Buffer.alloc(54 + pixels);
    out.write('BM', 0, 'latin1');
    out.writeUInt32LE(out.length, 2);
    out.writeUInt32LE(54, 10);
    out.writeUInt32LE(40, 14);
    out.writeInt32LE(SIDE, 18);
    out.writeInt32LE(-SIDE, 22);
    out.writeUInt16LE(1, 26);
    out.writeUInt16LE(32, 28);
    out.writeUInt32LE(pixels, 34);
    out.set(bgra.subarray(0, pixels), 54);
    return out;
  }
}
