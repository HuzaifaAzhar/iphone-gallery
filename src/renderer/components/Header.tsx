import { ChevronLeft, ListFilter, Minus, Plus, RectangleHorizontal, Square } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { goBack, NO_FILTERS, patchSettings, useStore, type Filters } from '../lib/store';

export function Header({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  const canBack = useStore((s) => s.back.length > 0), home = useStore((s) => s.route.v === 'library');
  return (
    <header className="header">
      {canBack && <button type="button" className={home ? 'icon wide-only' : 'icon'} aria-label="Back" title="Back" onClick={goBack}><ChevronLeft size={20} /></button>}
      <div className="titles"><h1>{title}</h1>{note && <p>{note}</p>}</div>
      <div className="tools">{children}</div>
    </header>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export function TileControls({ shape = true }: { shape?: boolean }) {
  const { tile, squareTiles } = useStore((s) => s.settings);
  const set = (t: number) => void patchSettings({ tile: Math.min(420, Math.max(56, Math.round(t))) });
  return (
    <>
      {shape && (
        <button type="button" className="icon" aria-pressed={!squareTiles} aria-label={squareTiles ? 'Show whole photos' : 'Show square tiles'} title={squareTiles ? 'Show whole photos' : 'Show square tiles'}
          onClick={() => void patchSettings({ squareTiles: !squareTiles })}>{squareTiles ? <RectangleHorizontal size={18} /> : <Square size={17} />}</button>
      )}
      <div className="zoom">
        <button type="button" className="icon" aria-label="Smaller tiles" title="Smaller tiles" onClick={() => set(tile / 1.3)}><Minus size={16} /></button>
        <input type="range" min={56} max={420} value={tile} aria-label="Tile size" onChange={(e) => set(Number(e.target.value))} />
        <button type="button" className="icon" aria-label="Larger tiles" title="Larger tiles" onClick={() => set(tile * 1.3)}><Plus size={16} /></button>
      </div>
    </>
  );
}

export function FilterMenu() {
  const f = useStore((s) => s.filters), newest = useStore((s) => s.settings.newestFirst);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const on = JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
  const set = (p: Partial<Filters>) => useStore.setState({ filters: { ...f, ...p } });
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', close); addEventListener('keydown', close);
    return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', close); };
  }, [open]);
  return (
    <div className="pop-wrap" ref={ref}>
      <button type="button" className={`icon${on ? ' active' : ''}`} aria-expanded={open} aria-label={on ? 'Filter, on' : 'Filter'} title="Filter and sort" onClick={() => setOpen(!open)}><ListFilter size={18} /></button>
      {open && (
        <div className="popover">
          <Segmented label="Kind" value={f.kind} options={[['all', 'Everything'], ['photos', 'Photos'], ['videos', 'Videos']]} onChange={(kind) => set({ kind })} />
          <Segmented label="Source" value={f.source} options={[['all', 'Any source'], ['camera', 'Camera'], ['apps', 'Apps']]} onChange={(source) => set({ source })} />
          <label className="switch"><span>Only favorites</span><input type="checkbox" checked={f.favorites} onChange={(e) => set({ favorites: e.target.checked })} /></label>
          <label className="switch"><span>Only edited</span><input type="checkbox" checked={f.edited} onChange={(e) => set({ edited: e.target.checked })} /></label>
          <label className="switch"><span>Include screenshots</span><input type="checkbox" checked={f.screenshots} onChange={(e) => set({ screenshots: e.target.checked })} /></label>
          <hr />
          <label className="switch"><span>Newest first</span><input type="checkbox" checked={newest} onChange={(e) => void patchSettings({ newestFirst: e.target.checked })} /></label>
          {on && <button type="button" className="btn" onClick={() => useStore.setState({ filters: NO_FILTERS })}>Clear filters</button>}
        </div>
      )}
    </div>
  );
}
