import { Check, Heart } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Asset } from '../../shared/types';
import { dayName, duration, longDate, monthName, num } from '../lib/format';
import { layout, monthKey, rowAt, type Grouping } from '../lib/layout';
import { api, isFav, openViewer, patchSettings, select, useStore } from '../lib/store';
import { Ribbon } from './Ribbon';
import { Thumb } from './Thumb';

const GAP = 3;
const positions = new Map<string, number>();

const Tile = memo(function Tile(p: { a: Asset; i: number; x: number; y: number; w: number; h: number; sel: boolean; fav: boolean; sharp: boolean }) {
  const { a } = p;
  const kind = a.video ? 'Video' : 'Photo';
  return (
    <button type="button" className="tile" data-i={p.i} aria-pressed={p.sel} draggable={!api.web}
      aria-label={`${kind}, ${longDate(a.t)}${p.fav ? ', favorite' : ''}`} style={{ transform: `translate(${p.x}px, ${p.y}px)`, width: p.w, height: p.h }}>
      <Thumb a={a} px={Math.min(p.w, p.h)} sharp={p.sharp} />
      {p.w > 90 && a.video && <span className="badge dur">{duration(a.dur)}</span>}
      {p.w > 90 && a.live && <span className="badge live" title="Live Photo"><i /></span>}
      {p.fav && <Heart className="badge fav" size={14} fill="currentColor" strokeWidth={0} />}
      <span className="check" data-check><Check size={14} strokeWidth={3} /></span>
    </button>
  );
});

export function Grid({ assets, group, square, tile, id, top, ribbon = true }: {
  assets: Asset[]; group: Grouping; square: boolean; tile: number; id: string; top?: ReactNode; ribbon?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 }), [offset, setOffset] = useState(0);
  const [scroll, setScroll] = useState(() => positions.get(id) ?? 0), [settled, setSettled] = useState(true);
  const selected = useStore((s) => s.selected), overlay = useStore((s) => s.overlay), places = useStore((s) => s.manifest!.dayPlaces);
  const jump = useStore((s) => s.jump);
  const anchor = useRef<number | null>(null), timer = useRef(0), frame = useRef(0);
  const showRibbon = ribbon && group !== 'none', compact = size.w < 620;
  const PAD = compact ? 0 : 20, RIBBON = compact ? 26 : 60;
  const width = Math.max(200, size.w - PAD - (showRibbon ? RIBBON : PAD));
  const L = useMemo(() => layout(assets, { width, tile, gap: GAP, square, group, header: group === 'day' || compact ? 52 : 68 }), [assets, width, tile, square, group, compact]);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => { setSize({ w: el.clientWidth, h: el.clientHeight }); setOffset(head.current?.offsetHeight ?? 0); };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (head.current) ro.observe(head.current);
    measure();
    return () => { ro.disconnect(); clearTimeout(timer.current); cancelAnimationFrame(frame.current); };
  }, []);
  // Put the scroll position back once the content is tall enough to hold it.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || !size.w) return;
    restored.current = true;
    scroller.current!.scrollTop = positions.get(id) ?? 0;
  }, [size.w, id]);
  // Changing the tile size or window width keeps the same photo at the top.
  const topPhoto = useRef(0);
  const shape = `${width}|${tile}|${square}|${group}`, lastShape = useRef(shape);
  useLayoutEffect(() => {
    if (lastShape.current === shape) return;
    lastShape.current = shape;
    if (scroller.current!.scrollTop < offset + 100) return;
    const row = L.rows.find((r) => r.cells?.some((c) => c.i === topPhoto.current));
    if (row) scroller.current!.scrollTop = row.y + offset - 60;
  }, [shape, L, offset]);
  useEffect(() => {
    if (!jump || !L.months.length || !size.w) return;
    const m = L.months.find((x) => x.key === jump.month) ?? L.months.find((x) => x.key.startsWith(jump.month));
    if (m) scroller.current!.scrollTop = m.y + offset;
    useStore.setState({ jump: null });
  }, [jump, L, offset, size.w]);

  const onScroll = () => {
    const y = scroller.current!.scrollTop;
    positions.set(id, y);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setScroll(y));
    setSettled(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSettled(true), 120);
  };

  const y0 = scroll - offset;
  const from = Math.max(0, rowAt(L.rows, y0 - 500)), to = rowAt(L.rows, y0 + size.h + 500);
  const rows = L.rows.slice(from, to + 1);
  const topRow = L.rows[Math.min(rowAt(L.rows, y0 + 60), L.rows.length - 1)];
  const topIndex = topRow ? (topRow.cells ? topRow.cells[0].i : topRow.header.from) : 0;
  topPhoto.current = topIndex;

  const ids = useMemo(() => assets.map((a) => a.id), [assets]);
  const toggle = useCallback((i: number, range: boolean) => {
    const next = new Set(useStore.getState().selected);
    if (range && anchor.current != null) for (let k = Math.min(anchor.current, i); k <= Math.max(anchor.current, i); k++) next.add(ids[k]);
    else { if (!next.delete(ids[i])) next.add(ids[i]); anchor.current = i; }
    select(next);
  }, [ids]);

  const at = (e: { target: EventTarget }) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); return t ? Number(t.dataset.i) : -1; };
  const onClick = (e: React.MouseEvent) => {
    const i = at(e);
    if (i < 0 || held.current) return;
    if (e.shiftKey || e.ctrlKey || selected.size || (e.target as HTMLElement).closest('[data-check]')) toggle(i, e.shiftKey);
    else openViewer(ids, i);
  };
  const onMenu = (e: React.MouseEvent) => {
    const i = at(e);
    if (i < 0) return;
    e.preventDefault();
    if (touches.current.size) return;
    useStore.setState({ menu: { x: e.clientX, y: e.clientY, ids: selected.has(ids[i]) ? [...selected] : [ids[i]] } });
  };
  const focusOn = (i: number) => {
    const r = L.rows.findIndex((x) => x.cells?.some((c) => c.i === i));
    if (r < 0) return;
    const row = L.rows[r], el = scroller.current!, y = row.y + offset;
    if (y < el.scrollTop + 60) el.scrollTop = y - 80; else if (y + row.h > el.scrollTop + size.h) el.scrollTop = y + row.h - size.h + 20;
    requestAnimationFrame(() => requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-i="${i}"]`)?.focus({ preventScroll: true })));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const i = at(e);
    if (i < 0) return;
    if (e.key === ' ') { e.preventDefault(); return toggle(i, e.shiftKey); }
    if (e.key === 'Enter') { e.preventDefault(); return openViewer(ids, i); }
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); return focusOn(Math.min(assets.length - 1, Math.max(0, i + d))); }
    const dy = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!dy) return;
    e.preventDefault();
    let r = L.rows.findIndex((x) => x.cells?.some((c) => c.i === i));
    const x = L.rows[r].cells!.find((c) => c.i === i)!, mid = x.x + x.w / 2;
    do r += dy; while (L.rows[r] && !L.rows[r].cells);
    const cells = L.rows[r]?.cells;
    if (cells) focusOn(cells.reduce((b, c) => (Math.abs(c.x + c.w / 2 - mid) < Math.abs(b.x + b.w / 2 - mid) ? c : b)).i);
  };
  const onDrag = (e: React.DragEvent) => {
    const i = at(e);
    e.preventDefault();
    if (i >= 0) api.drag(selected.has(ids[i]) ? [...selected] : [ids[i]]);
  };

  // Touch: hold a photo to start selecting, pinch to change the tile size.
  const held = useRef(false), hold = useRef(0), touches = useRef(new Map<number, { x: number; y: number }>()), spread = useRef(0);
  const gap = () => { const [a, b] = [...touches.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const release = (e: React.PointerEvent) => { touches.current.delete(e.pointerId); clearTimeout(hold.current); };
  const touch = {
    onPointerDown: (e: React.PointerEvent) => {
      held.current = false;
      if (e.pointerType !== 'touch') return;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      clearTimeout(hold.current);
      if (touches.current.size === 2) { spread.current = gap(); held.current = true; return; }
      const i = at(e);
      if (i >= 0) hold.current = window.setTimeout(() => { held.current = true; navigator.vibrate?.(12); toggle(i, false); }, 420);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = touches.current.get(e.pointerId);
      if (!p) return;
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9) clearTimeout(hold.current);
      if (touches.current.size !== 2) return;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const ratio = gap() / spread.current;
      if (ratio > 1.3 || ratio < 0.77) { spread.current = gap(); void patchSettings({ tile: Math.round(Math.min(420, Math.max(56, tile * (ratio > 1 ? 1.35 : 0.74)))) }); }
    },
    onPointerUp: release, onPointerCancel: release,
  };

  const topAsset = assets[topIndex];
  // The floating label takes over only once the group's own heading has left the screen.
  let above = Math.min(rowAt(L.rows, y0 + 60), L.rows.length - 1);
  while (above > 0 && !L.rows[above].header) above--;
  const pinned = group !== 'none' && topAsset && y0 > (L.rows[above]?.y ?? 0) + (L.rows[above]?.h ?? 0) - 6;
  return (
    <div className={compact ? 'grid-wrap compact' : 'grid-wrap'}>
      <div ref={scroller} className={`scroller grid${selected.size ? ' selecting' : ''}`} onScroll={onScroll} onClick={onClick} onContextMenu={onMenu} onKeyDown={onKey} onDragStart={onDrag} {...touch}>
        <div ref={head}>{top}</div>
        {!assets.length && <p className="empty">Nothing here. If a filter is on, clear it to see more.</p>}
        <div className="canvas" style={{ height: L.height + 40, marginLeft: PAD, width }}>
          {rows.map((r) => r.header ? (
            <div key={`h${r.header.key}`} className="group-head" style={{ transform: `translateY(${r.y}px)`, height: r.h }}>
              <h2>{group === 'day' ? dayName(r.header.key) : monthName(r.header.key)}</h2>
              <span>{group === 'day' ? places[r.header.key] : num(r.header.to - r.header.from)}</span>
              <button type="button" onClick={(e) => {
                e.stopPropagation();
                const own = ids.slice(r.header.from, r.header.to), next = new Set(selected);
                const all = own.every((x) => next.has(x));
                own.forEach((x) => (all ? next.delete(x) : next.add(x)));
                select(next);
              }}>{ids.slice(r.header.from, r.header.to).every((x) => selected.has(x)) ? 'Deselect' : 'Select'}</button>
            </div>
          ) : r.cells.map((c) => {
            const a = assets[c.i];
            return <Tile key={a.id} a={a} i={c.i} x={c.x} y={r.y} w={c.w} h={r.h} sel={selected.has(a.id)} fav={isFav(overlay, a)} sharp={settled} />;
          }))}
        </div>
      </div>
      {pinned && <div className="pinned" aria-hidden="true">{group === 'day' ? dayName(new Date(topAsset.t).toISOString().slice(0, 10)) : monthName(monthKey(topAsset.t))}</div>}
      {showRibbon && L.months.length > 2 && size.h > 0 && (
        <Ribbon compact={compact} months={L.months} height={size.h} total={L.height} scroll={y0} current={topAsset ? monthKey(topAsset.t) : ''}
          onJump={(y) => { scroller.current!.scrollTop = y + offset; }} />
      )}
    </div>
  );
}
