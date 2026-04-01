import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Asset, ExportFormat, ExportResult } from '../shared/types';
import type { Media } from './media';

const safe = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'photo';

/** Claims a name that is not taken, without ever overwriting: the exclusive create settles any race. */
async function claim(folder: string, stem: string, ext: string): Promise<string> {
  for (let n = 1; ; n++) {
    const file = path.join(folder, n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`);
    try { await (await fsp.open(file, 'wx')).close(); return file; } catch (e: any) { if (e.code !== 'EEXIST') throw e; }
  }
}

export function insideBackup(folder: string, root: string) {
  const rel = path.relative(root.toLowerCase(), path.resolve(folder).toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export async function exportAssets(media: Media, assets: Asset[], format: ExportFormat, live: boolean, folder: string,
  progress: (done: number) => void, cancelled: () => boolean): Promise<ExportResult> {
  const failed: string[] = [];
  let done = 0;
  for (const a of assets) {
    if (cancelled()) break;
    const written: string[] = [];
    try {
      const src = media.file(a, format !== 'original');
      const stem = safe(path.parse(a.name).name);
      // Set the file date to when it was taken, so other apps sort exports sensibly.
      const when = new Date(a.t + new Date(a.t).getTimezoneOffset() * 60000);
      const put = async (ext: string, write: (to: string) => Promise<unknown>) => {
        const to = await claim(folder, stem, ext);
        written.push(to);
        await write(to);
        await fsp.utimes(to, when, when);
      };
      if (format === 'jpeg' && !a.video && !/\.(jpe?g|gif)$/i.test(src)) await put('.jpg', async (to) => fsp.writeFile(to, await media.jpeg(a, true)));
      else await put(path.extname(src), (to) => fsp.copyFile(src, to));
      const mov = live && a.live ? media.liveFile(a, format !== 'original') : null;
      if (mov) await put(path.extname(mov), (to) => fsp.copyFile(mov, to));
      done++;
    } catch (e: any) {
      for (const f of written) await fsp.rm(f, { force: true });
      failed.push(`${a.name}: ${e?.code === 'ENOSPC' ? 'the disk is full' : e?.message ?? e}`);
      if (e?.code === 'ENOSPC') break;
    }
    progress(done + failed.length);
  }
  return { done, failed, folder, cancelled: cancelled() };
}
