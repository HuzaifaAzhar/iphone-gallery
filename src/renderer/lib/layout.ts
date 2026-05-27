import type { Asset } from '../../shared/types';

export interface Cell { i: number; x: number; w: number; }
export interface GridRow { y: number; h: number; cells: Cell[]; header: null; }
export interface HeaderRow { y: number; h: number; cells: null; header: { key: string; from: number; to: number }; }
export type Row = GridRow | HeaderRow;
export interface Layout { rows: Row[]; height: number; months: { key: string; y: number; count: number }[]; }
export type Grouping = 'day' | 'month' | 'none';

export const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
export const monthKey = (t: number) => dayKey(t).slice(0, 7);

/** Places every photo. Square mode packs a fixed grid; otherwise rows are justified to the photos' own shapes. */
export function layout(assets: Asset[], o: { width: number; tile: number; gap: number; square: boolean; group: Grouping; header: number }): Layout {
  const rows: Row[] = [], months: Layout['months'] = [];
  const cols = Math.max(2, Math.round((o.width + o.gap) / (o.tile + o.gap)));
  const side = (o.width - o.gap * (cols - 1)) / cols;
  let y = 0, i = 0;
  while (i < assets.length) {
    const key = o.group === 'day' ? dayKey(assets[i].t) : o.group === 'month' ? monthKey(assets[i].t) : '';
    let end = i + 1;
    if (o.group === 'none') end = assets.length;
    else while (end < assets.length && (o.group === 'day' ? dayKey(assets[end].t) : monthKey(assets[end].t)) === key) end++;
    if (o.group !== 'none') {
      const month = key.slice(0, 7), last = months[months.length - 1];
      if (last?.key === month) last.count += end - i; else months.push({ key: month, y, count: end - i });
      rows.push({ y, h: o.header, cells: null, header: { key, from: i, to: end } });
      y += o.header;
    }
    if (o.square) {
      for (let r = i; r < end; r += cols) {
        const cells: Cell[] = [];
        for (let c = 0; c < cols && r + c < end; c++) cells.push({ i: r + c, x: c * (side + o.gap), w: side });
        rows.push({ y, h: side, cells, header: null });
        y += side + o.gap;
      }
    } else {
      let start = i, sum = 0;
      const flush = (stop: number, full: boolean) => {
        const n = stop - start;
        const h = full ? (o.width - o.gap * (n - 1)) / sum : Math.min(o.tile * 1.15, (o.width - o.gap * (n - 1)) / sum);
        const cells: Cell[] = [];
        let x = 0;
        for (let k = start; k < stop; k++) { const w = shape(assets[k]) * h; cells.push({ i: k, x, w }); x += w + o.gap; }
        rows.push({ y, h, cells, header: null });
        y += h + o.gap;
        start = stop; sum = 0;
      };
      for (let k = i; k < end; k++) {
        sum += shape(assets[k]);
        if (sum * o.tile * 1.15 + o.gap * (k - start) >= o.width) flush(k + 1, true);
      }
      if (start < end) flush(end, false);
    }
    i = end;
  }
  return { rows, height: y, months };
}
const shape = (a: Asset) => (a.w > 0 && a.h > 0 ? Math.min(2.6, Math.max(0.5, a.w / a.h)) : 1);

/** First row whose bottom edge is below y. */
export function rowAt(rows: Row[], y: number): number {
  let lo = 0, hi = rows.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].y + rows[m].h < y) lo = m + 1; else hi = m; }
  return lo;
}
