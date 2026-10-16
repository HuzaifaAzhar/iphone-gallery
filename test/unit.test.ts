import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readPlace } from '../src/main/bplist';
import { exportAssets, insideBackup } from '../src/main/export';
import { findMedia } from '../src/main/locate';
import { OverlayStore } from '../src/main/store';
import { layout, rowAt } from '../src/renderer/lib/layout';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-'));
const asset = (i: number, o: any = {}) => ({ id: i, t: Date.UTC(2024, 5, 30 - Math.floor(i / 7), 12), w: [4, 3, 16, 1][i % 4] * 100, h: [3, 4, 9, 1][i % 4] * 100, ...o }) as any;

test('layout places every photo once, inside the width, without overlap', () => {
  const assets = Array.from({ length: 503 }, (_, i) => asset(i));
  for (const square of [true, false]) for (const group of ['day', 'month', 'none'] as const) for (const width of [320, 701, 1900]) {
    const L = layout(assets, { width, tile: 150, gap: 3, square, group, header: 50 }), seen: number[] = [];
    let bottom = 0;
    for (const r of L.rows) {
      assert.ok(r.y >= bottom - 0.01, 'rows do not overlap');
      bottom = r.y + r.h;
      let x = -1;
      for (const c of r.cells ?? []) { assert.ok(c.x > x && c.x + c.w <= width + 0.5, `${square} ${group} ${width}`); x = c.x + c.w - 0.01; seen.push(c.i); }
    }
    assert.deepEqual(seen, assets.map((_, i) => i));
    assert.equal(L.rows[rowAt(L.rows, L.rows[5].y + 1)], L.rows[5]);
  }
});

test('stored places are read from the archived plist, and junk is ignored', async () => {
  const { placeBlob } = await import(pathToFileURL(path.join(process.env.PROJECT!, 'test/fixture.mjs')).href);
  assert.deepEqual(readPlace(placeBlob('Port Ellery', 'Novaria')), { address: 'Port Ellery, Novaria', city: 'Port Ellery', state: null, country: 'Novaria' });
  assert.equal(readPlace(Buffer.alloc(64, 7)), null);
});

test('two processes sharing one changes file keep each other’s edits', () => {
  const file = path.join(tmp(), 'shared', 'my-changes.json'), a = new OverlayStore(file), b = new OverlayStore(file);
  a.setFavorite(['one'], true);
  b.setFavorite(['two'], true);
  a.saveAlbums([{ id: 'x', title: 'Trip', assets: ['one', 'one'] }]);
  assert.deepEqual(b.public.favorites, { one: true, two: true });
  assert.deepEqual(b.public.albums, [{ id: 'x', title: 'Trip', assets: ['one'] }]);
  assert.equal(b.setPasscode(null, '4821'), true);
  assert.equal(a.check('0000'), false);
  assert.equal(a.check('4821'), true);
  assert.equal(a.setPasscode('wrong', null), false);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('4821'));
});

test('a damaged changes file is set aside, not lost', () => {
  const dir = tmp(), file = path.join(dir, 'my-changes.json');
  fs.writeFileSync(file, '{"albums": [');
  new OverlayStore(file).setFavorite(['one'], true);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.damaged-') && fs.readFileSync(path.join(dir, f), 'utf8') === '{"albums": ['));
});

test('export never overwrites, never targets the backup, and stops when asked', async () => {
  const dir = tmp(), src = path.join(dir, 'src.JPG'), out = path.join(dir, 'out');
  fs.writeFileSync(src, 'new'); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'IMG_1.JPG'), 'already here');
  const media = { file: () => src, liveFile: () => null, jpeg: async () => new Uint8Array() } as any;
  const list = [asset(1, { name: 'IMG_1.JPG' }), asset(2, { name: 'IMG_1.JPG' }), asset(3, { name: 'a/b:c.JPG' })];
  const r = await exportAssets(media, list, 'original', false, out, () => {}, () => false);
  assert.deepEqual([r.done, r.failed.length], [3, 0]);
  assert.deepEqual(fs.readdirSync(out).sort(), ['IMG_1 (2).JPG', 'IMG_1 (3).JPG', 'IMG_1.JPG', 'b_c.JPG']);
  assert.equal(fs.readFileSync(path.join(out, 'IMG_1.JPG'), 'utf8'), 'already here');
  assert.equal((await exportAssets(media, list, 'original', false, out, () => {}, () => true)).done, 0);
  const root = path.join(dir, 'Media');
  assert.ok(insideBackup(path.join(root, 'DCIM'), root) && insideBackup(root, root) && !insideBackup(path.join(dir, 'Media copy'), root));
});

test('the backup is found from any sensible starting folder', () => {
  const dir = tmp(), media = path.join(dir, 'Phone', 'Media');
  fs.mkdirSync(path.join(media, 'PhotoData'), { recursive: true }); fs.mkdirSync(path.join(media, 'DCIM')); fs.writeFileSync(path.join(media, 'PhotoData/Photos.sqlite'), '');
  for (const p of [media, path.join(dir, 'Phone'), path.join(media, 'DCIM'), path.join(media, 'PhotoData')]) assert.equal(findMedia(p), media);
  assert.equal(findMedia(dir), null);
});
