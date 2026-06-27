import { useMemo, useRef, useState } from 'react';
import { count, monthName } from '../lib/format';

type Month = { key: string; y: number; count: number };

/**
 * The library's whole history down the right edge: one bar per month, as long as the month was busy.
 * Dragging scrubs through time, so a busy year takes the same effort to cross as a quiet one.
 */
export function Ribbon({ compact, months, height, total, scroll, current, onJump }: {
  compact: boolean; months: Month[]; height: number; total: number; scroll: number; current: string; onJump: (y: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const el = useRef<HTMLDivElement>(null), dragging = useRef(false);
  const TOP = 14, span = height - TOP * 2, slot = span / months.length;
  const peak = useMemo(() => Math.sqrt(Math.max(...months.map((m) => m.count))), [months]);
  const years = useMemo(() => {
    const out: { year: string; i: number }[] = [];
    months.forEach((m, i) => { const y = m.key.slice(0, 4); if (out[out.length - 1]?.year !== y && (!out.length || (i - out[out.length - 1].i) * slot > 17)) out.push({ year: y, i }); });
    return out;
  }, [months, slot]);

  const end = (i: number) => (i + 1 < months.length ? months[i + 1].y : total);
  const now = Math.max(0, months.findIndex((m) => m.key === current));
  const frac = Math.min(1, Math.max(0, (scroll - months[now].y) / Math.max(1, end(now) - months[now].y)));
  const locate = (clientY: number) => {
    const p = Math.min(months.length - 0.001, Math.max(0, (clientY - el.current!.getBoundingClientRect().top - TOP) / slot));
    const i = Math.floor(p);
    return { i, y: months[i].y + (p - i) * (end(i) - months[i].y) };
  };
  const move = (e: React.PointerEvent) => { const { i, y } = locate(e.clientY); setHover(i); if (dragging.current) onJump(y); };
  const step = (e: React.KeyboardEvent) => {
    const d = { ArrowUp: -1, ArrowDown: 1, PageUp: -12, PageDown: 12 }[e.key];
    if (!d) return;
    e.preventDefault();
    onJump(months[Math.min(months.length - 1, Math.max(0, now + d))].y);
  };
  return (
    <div ref={el} className="ribbon" role="slider" tabIndex={0} aria-label="Timeline" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={months.length - 1}
      aria-valuenow={now} aria-valuetext={monthName(months[now].key)} onKeyDown={step} onPointerMove={move} onPointerLeave={() => !dragging.current && setHover(null)}
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); const { i, y } = locate(e.clientY); setHover(i); onJump(y); }}
      onPointerUp={() => { dragging.current = false; setHover(null); }}>
      <svg width={compact ? 26 : 60} height={height} aria-hidden="true">
        {months.map((m, i) => {
          const w = Math.max(2, (Math.sqrt(m.count) / peak) * (compact ? 13 : 22)), right = compact ? 23 : 54;
          return <rect key={m.key} className={i === hover ? 'on' : ''} x={right - w} y={TOP + i * slot + slot * 0.15} width={w} height={Math.max(1, slot * 0.7)} rx={Math.min(1.5, slot * 0.3)} />;
        })}
        {!compact && years.map((y) => <text key={y.i} x="2" y={TOP + y.i * slot + Math.min(slot, 12) / 2 + 4}>{y.year}</text>)}
        <line x1={compact ? 5 : 26} x2={compact ? 26 : 58} y1={TOP + (now + frac) * slot} y2={TOP + (now + frac) * slot} />
      </svg>
      {hover != null && (
        <div className="ribbon-tip" style={{ top: Math.min(height - 40, Math.max(6, TOP + hover * slot - 14)), right: compact ? 34 : 62 }}>
          <b>{monthName(months[hover].key)}</b> {count(months[hover].count, 'item')}
        </div>
      )}
    </div>
  );
}
