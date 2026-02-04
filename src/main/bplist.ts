/** Minimal binary property list reader, enough for the NSKeyedArchiver blobs in Photos.sqlite. */
export class Uid { constructor(public readonly index: number) {} }

export function parseBplist(buf: Buffer): any {
  if (buf.length < 40 || buf.toString('latin1', 0, 6) !== 'bplist') throw new Error('Not a binary plist');
  const trailer = buf.length - 32;
  const offSize = buf[trailer + 6], refSize = buf[trailer + 7];
  const count = Number(buf.readBigUInt64BE(trailer + 8));
  const top = Number(buf.readBigUInt64BE(trailer + 16));
  const table = Number(buf.readBigUInt64BE(trailer + 24));
  if (count > buf.length) throw new Error('Corrupt plist');
  const uint = (at: number, n: number) => n <= 6 ? buf.readUIntBE(at, n) : Number(buf.readBigUInt64BE(at + n - 8));
  const cache = new Map<number, any>();

  const read = (ref: number): any => {
    if (cache.has(ref)) return cache.get(ref);
    let at = uint(table + ref * offSize, offSize);
    const marker = buf[at++];
    const kind = marker >> 4, info = marker & 15;
    const length = () => {
      if (info !== 15) return info;
      const n = 1 << (buf[at++] & 15);
      const v = uint(at, n);
      at += n;
      return v;
    };
    let out: any = null;
    switch (kind) {
      case 0: out = info === 8 ? false : info === 9 ? true : null; break;
      case 1: { const n = 1 << info; out = n >= 8 ? Number(buf.readBigInt64BE(at + n - 8)) : uint(at, n); break; }
      case 2: out = info === 2 ? buf.readFloatBE(at) : buf.readDoubleBE(at); break;
      case 3: out = buf.readDoubleBE(at); break;
      case 4: { const n = length(); out = buf.subarray(at, at + n); break; }
      case 5: { const n = length(); out = buf.toString('latin1', at, at + n); break; }
      case 6: { const n = length(); out = Buffer.from(buf.subarray(at, at + n * 2)).swap16().toString('utf16le'); break; }
      case 8: out = new Uid(uint(at, info + 1)); break;
      case 10: case 12: {
        const n = length();
        out = [];
        cache.set(ref, out);
        for (let i = 0; i < n; i++) out.push(read(uint(at + i * refSize, refSize)));
        break;
      }
      case 13: {
        const n = length();
        out = {};
        cache.set(ref, out);
        for (let i = 0; i < n; i++) out[read(uint(at + i * refSize, refSize))] = read(uint(at + (n + i) * refSize, refSize));
        break;
      }
    }
    cache.set(ref, out);
    return out;
  };
  return read(top);
}

export interface Place { address: string | null; city: string | null; state: string | null; country: string | null; }

/** Reads Apple's stored reverse geocode, so places need no network lookup. */
export function readPlace(blob: Uint8Array): Place | null {
  try {
    const plist = parseBplist(Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength));
    const objects: any[] = plist.$objects;
    const get = (v: any) => (v instanceof Uid ? objects[v.index] : v);
    const text = (v: any) => { const s = get(v); return typeof s === 'string' && s !== '$null' && s.trim() ? s.trim() : null; };
    const info = get(plist.$top.root);
    const postal = get(info.postalAddress);
    const p = postal && typeof postal === 'object' ? postal : {};
    return { address: text(info.addressString), city: text(p._city), state: text(p._state), country: text(p._country) };
  } catch {
    return null;
  }
}
