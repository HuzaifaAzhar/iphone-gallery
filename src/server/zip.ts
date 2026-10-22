import fs from 'node:fs';
import { crc32 } from 'node:zlib';

export interface ZipItem { name: string; date: Date; data: string | (() => Promise<Uint8Array>); }

/** Streams a ZIP without compressing: photos and videos are already compressed, and this keeps memory flat. */
export async function* zip(items: ZipItem[]): AsyncGenerator<Buffer> {
  const central: Buffer[] = [], used = new Set<string>();
  let at = 0;
  for (const item of items) {
    let name = item.name;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = item.name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
    used.add(name.toLowerCase());
    const label = Buffer.from(name, 'utf8'), d = item.date;
    const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1);
    const day = ((Math.max(1980, d.getUTCFullYear()) - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
    // Bit 3: sizes follow the data. Bit 11: names are UTF-8.
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0808, 6); head.writeUInt16LE(time, 10); head.writeUInt16LE(day, 12); head.writeUInt16LE(label.length, 26);
    const start = at;
    yield Buffer.concat([head, label]);
    at += 30 + label.length;
    let crc = 0, size = 0;
    const source = typeof item.data === 'string' ? fs.createReadStream(item.data, { highWaterMark: 1 << 20 }) : [Buffer.from(await item.data())];
    for await (const chunk of source as AsyncIterable<Buffer>) { crc = crc32(chunk, crc); size += chunk.length; yield chunk; }
    const foot = Buffer.alloc(16);
    foot.writeUInt32LE(0x08074b50, 0); foot.writeUInt32LE(crc, 4); foot.writeUInt32LE(size, 8); foot.writeUInt32LE(size, 12);
    yield foot;
    at += size + 16;
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(time, 12); c.writeUInt16LE(day, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(size, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(label.length, 28); c.writeUInt32LE(start, 42);
    central.push(c, label);
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  yield Buffer.concat([dir, end]);
}
/** Above this the format needs extensions that some phone unzip tools lack. */
export const ZIP_LIMIT = 3.9e9;
