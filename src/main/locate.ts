import fs from 'node:fs';
import path from 'node:path';

const isMedia = (dir: string) => fs.existsSync(path.join(dir, 'PhotoData', 'Photos.sqlite'));

/** Accepts the Media folder, something inside it, or a folder that contains it. */
export function findMedia(start: string): string | null {
  const dir = path.resolve(start);
  for (const c of [dir, path.join(dir, 'Media'), path.join(dir, 'Gallery', 'Media')]) if (isMedia(c)) return c;
  const base = path.basename(dir).toLowerCase();
  if ((base === 'photodata' || base === 'dcim') && isMedia(path.dirname(dir))) return path.dirname(dir);
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory() && isMedia(path.join(dir, e.name))) return path.join(dir, e.name);
  } catch { /* unreadable folder */ }
  return null;
}

/** The app is normally kept beside the backup, so look in the folders above it. */
export function findNearby(from: string): string | null {
  for (let dir = path.resolve(from), i = 0; i < 8; i++, dir = path.dirname(dir)) {
    if (isMedia(path.join(dir, 'Media'))) return path.join(dir, 'Media');
    if (dir === path.dirname(dir)) break;
  }
  return null;
}
