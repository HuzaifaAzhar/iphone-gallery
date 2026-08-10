import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FolderOpen, FolderPlus, Heart, Info, Maximize, Play, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Asset, Details } from '../../shared/types';
import { Thumb } from '../components/Thumb';
import { personName } from '../lib/collections';
import { bytes, longDate, message, time } from '../lib/format';
import { api, attempt, copy, favorite, go, isFav, play, useStore } from '../lib/store';
import { baseMap } from './MapView';
import { Face } from './Collections';

const close = () => { useStore.setState({ viewer: null }); void api.fullscreen(false); };

export function Viewer() {
  const v = useStore((s) => s.viewer)!, byId = useStore((s) => s.byId), overlay = useStore((s) => s.overlay), busy = useStore((s) => !!s.dialog || !!s.slideshow);
  const a = byId.get(v.ids[v.at])!, root = useRef<HTMLDivElement>(null);
  // Focus moves into the viewer, and back to the grid afterwards.
  useEffect(() => { const before = document.activeElement as HTMLElement | null; root.current!.focus(); return () => before?.focus({ preventScroll: true }); }, []);
  const [info, setInfo] = useState(false), [original, setOriginal] = useState(false), [turn, setTurn] = useState(0), [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false), [bare, setBare] = useState(false);
  const zoom = useRef<{ by: (f: number) => void; reset: () => void }>(null);
  const move = useCallback((d: number) => {
    const s = useStore.getState().viewer!;
    const at = s.at + d;
    if (at >= 0 && at < s.ids.length) useStore.setState({ viewer: { ...s, at } });
  }, []);
  useEffect(() => { setOriginal(false); setTurn(0); }, [a.id]);
  // Decode the neighbours ahead of time so moving to them is instant.
  useEffect(() => {
    const t = setTimeout(() => [1, -1].forEach((d) => { const n = byId.get(v.ids[v.at + d]); if (n && !n.video && !n.missing) new Image().src = `/_m/view/${n.id}?v=current`; }), 250);
    return () => clearTimeout(t);
  }, [v, byId]);
  useEffect(() => {
    if (busy) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input[type=text], textarea') || e.altKey) return;
      const video = document.querySelector<HTMLVideoElement>('.viewer video.main');
      const map: Record<string, () => void> = {
        ArrowLeft: () => move(-1), ArrowRight: () => move(1), Home: () => move(-useStore.getState().viewer!.at),
        Escape: () => (full ? toggleFull() : close()), i: () => setInfo((x) => !x), f: () => void favorite([a.id]), F11: toggleFull,
        r: () => setTurn((t) => t + 90), o: () => a.edited && setOriginal((x) => !x), '+': () => zoom.current?.by(1.4), '=': () => zoom.current?.by(1.4), '-': () => zoom.current?.by(1 / 1.4), '0': () => zoom.current?.reset(),
        ' ': () => { if (video) void (video.paused ? video.play() : video.pause()); else if (a.live) document.querySelector<HTMLButtonElement>('.live-btn')?.click(); },
      };
      const fn = e.ctrlKey ? { c: () => void copy(a.id), e: () => useStore.setState({ dialog: { d: 'export', ids: [a.id] } }) }[e.key.toLowerCase()] : map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (fn) { e.preventDefault(); e.stopPropagation(); fn(); }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  });
  const toggleFull = () => { const n = !full; setFull(n); void api.fullscreen(n); };
  useEffect(() => {
    if (!full) return setIdle(false);
    let t = 0;
    const wake = () => { setIdle(false); clearTimeout(t); t = window.setTimeout(() => setIdle(true), 2200); };
    wake();
    addEventListener('pointermove', wake);
    return () => { clearTimeout(t); removeEventListener('pointermove', wake); };
  }, [full]);

  const fav = isFav(overlay, a);
  return (
    <div className={`viewer${idle ? ' idle' : ''}${bare ? ' bare' : ''}`} role="dialog" aria-modal="true" aria-label={a.name} tabIndex={-1} ref={root}>
      <div className="viewer-main">
        <div className="viewer-bar">
          <button type="button" className="icon" aria-label="Close" title="Close (Esc)" onClick={close}><X size={20} /></button>
          <div className="titles"><b>{longDate(a.t)}</b><small>{[time(a.t), a.city].filter(Boolean).join(', ')}</small></div>
          <div className="tools">
            {a.edited && <button type="button" className="btn" aria-pressed={original} onClick={() => setOriginal(!original)}>{original ? 'Show edited' : 'Show original'}</button>}
            {!a.video && <>
              <button type="button" className="icon" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoom.current?.by(1 / 1.4)}><ZoomOut size={18} /></button>
              <button type="button" className="icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom.current?.by(1.4)}><ZoomIn size={18} /></button>
            </>}
            <button type="button" className="icon" aria-label="Rotate view" title="Rotate view (R)" onClick={() => setTurn(turn + 90)}><RotateCw size={17} /></button>
            <button type="button" className={`icon${fav ? ' fav' : ''}`} aria-pressed={fav} aria-label="Favorite" title="Favorite (F)" onClick={() => void favorite([a.id])}><Heart size={18} fill={fav ? 'currentColor' : 'none'} /></button>
            <button type="button" className="icon" aria-label="Add to album" title="Add to album" onClick={() => useStore.setState({ dialog: { d: 'album', ids: [a.id] } })}><FolderPlus size={18} /></button>
            <button type="button" className="icon" aria-label="Export" title="Export (Ctrl+E)" onClick={() => useStore.setState({ dialog: { d: 'export', ids: [a.id] } })}><Download size={18} /></button>
            <button type="button" className="icon" aria-label="Slideshow" title="Slideshow from here" onClick={() => play(v.ids, '', v.at)}><Play size={18} /></button>
            <button type="button" className="icon" aria-label="Full screen" title="Full screen (F11)" onClick={toggleFull}><Maximize size={17} /></button>
            <button type="button" className="icon" aria-pressed={info} aria-label="Info" title="Info (I)" onClick={() => setInfo(!info)}><Info size={18} /></button>
          </div>
        </div>
        {a.missing ? <div className="stage note"><p>This file is listed in the photo database but isn’t in the backup.</p></div>
          : a.video ? <VideoStage key={`${a.id}${original}`} a={a} original={original} turn={turn} />
          : <PhotoStage key={`${a.id}${original}`} a={a} original={original} turn={turn} control={zoom} onMove={move} onTap={() => setBare((b) => !b)} />}
        {v.at > 0 && <button type="button" className="arrow left" aria-label="Previous" onClick={() => move(-1)}><ChevronLeft size={26} /></button>}
        {v.at < v.ids.length - 1 && <button type="button" className="arrow right" aria-label="Next" onClick={() => move(1)}><ChevronRight size={26} /></button>}
        {v.ids.length > 1 && <Strip ids={v.ids} at={v.at} />}
      </div>
      {info && <InfoPanel a={a} onClose={() => setInfo(false)} />}
    </div>
  );
}

