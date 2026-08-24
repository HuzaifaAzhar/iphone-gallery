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

function useBox() {
  const ref = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!, m = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(m);
    ro.observe(el); m();
    return () => ro.disconnect();
  }, []);
  return [ref, box] as const;
}
/** Size that fits the box, allowing for a quarter turn. Small images are not blown up past their real size. */
function fit(w: number, h: number, box: { w: number; h: number }, turn: number) {
  const side = turn % 180 !== 0, bw = side ? box.h : box.w, bh = side ? box.w : box.h;
  const s = Math.min(bw / w, bh / h, Math.max(1, 480 / Math.max(w, h)));
  return { w: w * s, h: h * s };
}

function PhotoStage({ a, original, turn, control, onMove, onTap }: { onMove: (d: number) => void; onTap: () => void; a: Asset; original: boolean; turn: number; control: React.RefObject<{ by: (f: number) => void; reset: () => void } | null> }) {
  const [ref, box] = useBox();
  const [dim, setDim] = useState({ w: a.w || 4, h: a.h || 3 }), [ready, setReady] = useState(false), [bad, setBad] = useState(false);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const [live, setLive] = useState(false);
  const f = fit(dim.w, dim.h, box, turn), max = Math.max(6, (dim.w / f.w) * 2 || 6);
  const zoomAt = useCallback((factor: number, cx = 0, cy = 0) => setZ((p) => {
    const s = Math.min(max, Math.max(1, p.s * factor));
    return s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: cx - ((cx - p.x) * s) / p.s, y: cy - ((cy - p.y) * s) / p.s };
  }), [max]);
  useEffect(() => { control.current = { by: (k) => zoomAt(k), reset: () => setZ({ s: 1, x: 0, y: 0 }) }; }, [control, zoomAt]);
  useEffect(() => {
    const el = ref.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0018), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [ref, zoomAt]);
  const drag = useRef<{ x: number; y: number } | null>(null);
  // Fingers: swipe between photos, swipe down to close, pinch to zoom, tap to hide the controls.
  const fingers = useRef(new Map<number, { x: number; y: number }>()), from = useRef({ x: 0, y: 0, t: 0, d: 0, many: false }), [slide, setSlide] = useState({ x: 0, y: 0 });
  const middle = () => { const p = [...fingers.current.values()], r = ref.current!.getBoundingClientRect(); return { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), x: (p[0].x + p[1].x) / 2 - r.left - r.width / 2, y: (p[0].y + p[1].y) / 2 - r.top - r.height / 2 }; };
  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (fingers.current.size === 1) from.current = { x: e.clientX, y: e.clientY, t: Date.now(), d: 0, many: false };
    else if (fingers.current.size === 2) { from.current.d = middle().d; from.current.many = true; setSlide({ x: 0, y: 0 }); }
  };
  const swipe = (e: React.PointerEvent) => {
    const last = fingers.current.get(e.pointerId);
    if (!last) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.current.size === 2) { const m = middle(); zoomAt(m.d / from.current.d, m.x, m.y); from.current.d = m.d; }
    else if (z.s > 1) setZ((p) => ({ ...p, x: p.x + e.clientX - last.x, y: p.y + e.clientY - last.y }));
    else if (!from.current.many) { const x = e.clientX - from.current.x, y = e.clientY - from.current.y; setSlide(Math.abs(x) > Math.abs(y) ? { x, y: 0 } : { x: 0, y: Math.max(0, y) }); }
  };
  const lift = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId) || fingers.current.size) return;
    const x = e.clientX - from.current.x, y = e.clientY - from.current.y;
    setSlide({ x: 0, y: 0 });
    if (from.current.many || e.type === 'pointercancel') return;
    if (Math.hypot(x, y) < 8) { if (Date.now() - from.current.t < 300) onTap(); }
    else if (z.s > 1) return;
    else if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y)) onMove(x < 0 ? 1 : -1);
    else if (y > 90) close();
  };
  return (
    <div ref={ref} className={`stage${z.s > 1 ? ' zoomed' : ''}`}
      onDoubleClick={(e) => { const r = ref.current!.getBoundingClientRect(); if (z.s > 1) setZ({ s: 1, x: 0, y: 0 }); else zoomAt(Math.max(2, dim.w / f.w / devicePixelRatio), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }}
      onPointerDown={(e) => { if (e.pointerType === 'touch') down(e); else if (z.s > 1 && e.button === 0 && !(e.target as HTMLElement).closest('button')) { drag.current = { x: e.clientX - z.x, y: e.clientY - z.y }; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => { if (e.pointerType === 'touch') swipe(e); else if (drag.current) setZ((p) => ({ ...p, x: e.clientX - drag.current!.x, y: e.clientY - drag.current!.y })); }}
      onPointerUp={(e) => { if (e.pointerType === 'touch') lift(e); drag.current = null; }} onPointerCancel={lift}
      onContextMenu={(e) => { if (fingers.current.size) return; e.preventDefault(); useStore.setState({ menu: { x: e.clientX, y: e.clientY, ids: [a.id] } }); }}>
      {box.w > 0 && (
        <div className="photo" style={{ width: f.w, height: f.h, transform: `translate(${z.x + slide.x}px, ${z.y + slide.y}px) scale(${z.s}) rotate(${turn}deg)` }}>
          {!ready && !original && <Thumb a={a} px={200} />}
          <img className={ready ? 'main ready' : 'main'} src={`/_m/view/${a.id}?v=${original ? 'original' : 'current'}`} alt={a.name} draggable={false}
            onLoad={(e) => { setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); setReady(true); }} onError={() => setBad(true)} />
          {live && <video className="main live" playsInline src={`/_m/live/${a.id}?v=${original ? 'original' : 'current'}`} autoPlay onEnded={() => setLive(false)} onError={() => setLive(false)} />}
        </div>
      )}
      {bad && <div className="stage-note"><p>This photo couldn’t be read.</p><button type="button" className="btn" onClick={() => void attempt(() => api.openWith(a.id))}>{api.web ? 'Download it' : 'Open in another app'}</button></div>}
      {a.live && <button type="button" className="live-btn" aria-pressed={live} onClick={() => setLive(!live)}><span className="badge live"><i /></span>{live ? 'Stop' : 'Play Live Photo'}</button>}
    </div>
  );
}

function VideoStage({ a, original, turn }: { a: Asset; original: boolean; turn: number }) {
  const [ref, box] = useBox();
  const [dim, setDim] = useState({ w: a.w || 16, h: a.h || 9 }), [bad, setBad] = useState(false), [rate, setRate] = useState(1), [loop, setLoop] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const [copyState, setCopy] = useState<'none' | 'working' | 'ready'>('none');
  // A browser without HEVC gets an H.264 copy made by the server; the desktop app plays the original.
  const failed = () => {
    if (!api.web || copyState === 'ready') return setBad(true);
    setCopy('working');
  };
  useEffect(() => {
    if (copyState !== 'working') return;
    let on = true, t = 0;
    const ask = async () => {
      const r = await api.convert(a.id, original).catch(() => 'failed' as const);
      if (!on) return;
      if (r === 'working') t = window.setTimeout(ask, 1500); else if (r === 'ready') setCopy('ready'); else { setCopy('none'); setBad(true); }
    };
    void ask();
    return () => { on = false; clearTimeout(t); };
  }, [copyState, a.id, original]);
  const f = fit(dim.w, dim.h, box, turn);
  const flat = turn % 360 === 0;
  useEffect(() => { if (video.current) video.current.playbackRate = rate; }, [rate]);
  return (
    <div ref={ref} className="stage">
      {copyState === 'working' && <div className="stage-note" role="status"><p>This device can’t play the original, so a copy is being made. It’s kept for next time.</p></div>}
      {box.w > 0 && !bad && copyState !== 'working' && (
        <div className="photo" style={flat ? { width: '100%', height: '100%' } : { width: f.w, height: f.h, transform: `rotate(${turn}deg)` }}>
          <video ref={video} playsInline className="main ready" src={`/_m/${copyState === 'ready' ? 'h264' : 'video'}/${a.id}?v=${original ? 'original' : 'current'}`} controls controlsList="nodownload noremoteplayback" autoPlay loop={loop}
            onLoadedMetadata={(e) => setDim({ w: e.currentTarget.videoWidth || dim.w, h: e.currentTarget.videoHeight || dim.h })} onError={failed} />
        </div>
      )}
      {bad && <div className="stage-note"><p>This video uses a format the app can’t play.</p><button type="button" className="btn" onClick={() => void attempt(() => api.openWith(a.id))}>{api.web ? 'Download it' : 'Open in another app'}</button></div>}
      {!bad && <div className="video-tools">
        {[0.25, 0.5, 1, 1.5, 2].map((r) => <button key={r} type="button" aria-pressed={r === rate} aria-label={`Speed ${r}`} onClick={() => setRate(r)}>{r}×</button>)}
        <button type="button" aria-pressed={loop} onClick={() => setLoop(!loop)}>Loop</button>
      </div>}
    </div>
  );
}

function Strip({ ids, at }: { ids: number[]; at: number }) {
  const byId = useStore((s) => s.byId), W = 46;
  const from = Math.max(0, at - 24), list = ids.slice(from, at + 25);
  return (
    <div className="strip"><div style={{ transform: `translateX(${-(at - from) * W - W / 2}px)` }}>
      {list.map((id, k) => <button key={id} type="button" tabIndex={-1} aria-label={`Item ${from + k + 1}`} aria-current={from + k === at} onClick={() => useStore.setState({ viewer: { ids, at: from + k } })}><Thumb a={byId.get(id)!} px={44} /></button>)}
    </div></div>
  );
}

function InfoPanel({ a, onClose }: { a: Asset; onClose: () => void }) {
  const [d, setD] = useState<Details | null>(null), [error, setError] = useState('');
  const { manifest, overlay } = useStore();
  useEffect(() => { let on = true; setError(''); api.details(a.id).then((x) => on && setD(x), (e) => on && setError(message(e))); return () => { on = false; }; }, [a.id]);
  const m = manifest!;
  const leave = (r: Parameters<typeof go>[0]) => { close(); go(r); };
  const exposure = d && [d.iso && `ISO ${d.iso}`, d.focal35 && `${Math.round(d.focal35)} mm`, d.aperture && `ƒ/${d.aperture.toFixed(1)}`,
    d.shutter && (d.shutter >= 1 ? `${d.shutter.toFixed(1)} s` : `1/${Math.round(1 / d.shutter)} s`), d.flash && 'Flash'].filter(Boolean);
  const text = d?.text.filter((t) => t.length > 1).join(' ');
  return (
    <aside className="info scroller" aria-label="Details">
      <button type="button" className="icon info-close" aria-label="Close details" onClick={onClose}><X size={18} /></button>
      <h2>{a.name}</h2>
      <p>{longDate(a.t)}, {time(a.t)}</p>
      {error && <p className="bad">{error}</p>}
      {d?.caption && <p className="caption">{d.caption}</p>}
      {d && <dl>
        <div><dt>Size</dt><dd>{a.w} × {a.h}{!a.video && `, ${((a.w * a.h) / 1e6).toFixed(1)} MP`}<br />{bytes(d.size)}</dd></div>
        {d.camera && <div><dt>Camera</dt><dd>{d.camera}{d.lens && d.lens !== d.camera && <><br /><small>{d.lens.replace(`${d.camera} `, '')}</small></>}</dd></div>}
        {!!exposure?.length && <div><dt>Exposure</dt><dd>{exposure.join(', ')}</dd></div>}
        {a.video && <div><dt>Video</dt><dd>{[d.codec === 'hvc1' ? 'HEVC' : d.codec === 'avc1' ? 'H.264' : d.codec, d.fps && `${Math.round(d.fps)} fps`].filter(Boolean).join(', ') || 'Unknown format'}</dd></div>}
        {a.app && <div><dt>Saved from</dt><dd><button type="button" className="link" onClick={() => leave({ v: 'app', id: a.app! })}>{a.app}</button></dd></div>}
        {(d.address || a.lat != null) && <div><dt>Place</dt><dd>{d.address ?? `${a.lat!.toFixed(5)}, ${a.lon!.toFixed(5)}`}</dd></div>}
      </dl>}
      {a.lat != null && <MiniMap key={a.id} a={a} />}
      {!!d?.people.length && <><h3>People</h3><div className="mini-people">{m.people.filter((p) => d.people.includes(p.id)).map((p) => <button key={p.id} type="button" title={personName(overlay, p) ?? 'Unnamed person'} aria-label={personName(overlay, p) ?? 'Unnamed person'} onClick={() => leave({ v: 'person', id: p.id })}><Face p={p} size={48} /></button>)}</div></>}
      {!!d?.albums.length && <><h3>Albums</h3><div className="tags">{m.albums.filter((x) => d.albums.includes(x.id)).map((x) => <button key={x.id} type="button" className="chip" onClick={() => leave({ v: 'album', id: x.id })}>{x.title}</button>)}</div></>}
      {!!d?.scenes.length && <><h3>In this photo</h3><div className="tags">{d.scenes.slice(0, 16).map((x) => <button key={x} type="button" className="chip" onClick={() => { useStore.setState({ search: { text: x, chips: [] } }); leave({ v: 'search' }); }}>{x}</button>)}</div></>}
      {text && <><h3>Words found</h3><p className="words">{text}</p></>}
      <div className="info-actions">
        {!a.video && <button type="button" className="btn" onClick={() => void copy(a.id)}><Copy size={15} />Copy photo</button>}
        {!api.web && <button type="button" className="btn" onClick={() => void attempt(() => api.reveal(a.id))}><FolderOpen size={15} />Show in folder</button>}
        {!api.web && <button type="button" className="btn" onClick={() => void attempt(() => api.openWith(a.id))}><ExternalLink size={15} />Open in another app</button>}
      </div>
    </aside>
  );
}

function MiniMap({ a }: { a: Asset }) {
  const el = useRef<HTMLDivElement>(null), online = useStore((s) => s.settings.onlineMaps);
  useEffect(() => {
    const map = baseMap(el.current!, online, { dragging: false, scrollWheelZoom: false, doubleClickZoom: false, keyboard: false, boxZoom: false });
    map.setView([a.lat!, a.lon!], online ? 14 : 5);
    return () => { map.remove(); };
  }, [a, online]);
  return <div className="mini-map"><div ref={el} /><i /></div>;
}
