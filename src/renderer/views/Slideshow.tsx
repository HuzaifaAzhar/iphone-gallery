import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, useStore } from '../lib/store';

export function Slideshow() {
  const s = useStore((x) => x.slideshow)!, byId = useStore((x) => x.byId);
  const [at, setAt] = useState(s.at), [prev, setPrev] = useState<number | null>(null), [playing, setPlaying] = useState(true), [idle, setIdle] = useState(false), [loaded, setLoaded] = useState(-1);
  const nextRef = useRef<(d: number) => void>(() => {});
  nextRef.current = (d) => { setPrev(at); setAt((at + d + s.ids.length) % s.ids.length); };
  const a = byId.get(s.ids[at])!;
  const stop = () => { useStore.setState({ slideshow: null }); void api.fullscreen(false); };
  useEffect(() => { void api.fullscreen(true); }, []);
  // The clock starts when the picture is up, so a slow decode never eats into its time on screen.
  useEffect(() => {
    if (!playing || loaded !== at || a.video) return;
    const t = setTimeout(() => nextRef.current(1), 4500);
    return () => clearTimeout(t);
  }, [playing, loaded, at, a.video]);
  useEffect(() => { const n = byId.get(s.ids[(at + 1) % s.ids.length]); if (n && !n.video) new Image().src = `/_m/view/${n.id}`; }, [at, byId, s.ids]);
  useEffect(() => {
    let t = 0;
    const wake = () => { setIdle(false); clearTimeout(t); t = window.setTimeout(() => setIdle(true), 2000); };
    const key = (e: KeyboardEvent) => {
      const f = { Escape: stop, ' ': () => setPlaying((p) => !p), ArrowRight: () => nextRef.current(1), ArrowLeft: () => nextRef.current(-1) }[e.key];
      if (f) { e.preventDefault(); e.stopPropagation(); f(); }
    };
    wake();
    addEventListener('pointermove', wake); addEventListener('keydown', key, true);
    return () => { clearTimeout(t); removeEventListener('pointermove', wake); removeEventListener('keydown', key, true); };
  }, []);
  const slide = (i: number, cls: string) => {
    const x = byId.get(s.ids[i])!;
    if (x.video) return <video key={x.id} className={`slide ${cls}`} src={`/_m/video/${x.id}`} autoPlay muted playsInline onLoadedData={() => setLoaded(i)} onEnded={() => playing && cls === 'in' && nextRef.current(1)} onError={() => cls === 'in' && nextRef.current(1)} />;
    return <img key={x.id} className={`slide ${cls} drift-${i % 3}${loaded === i || cls === 'out' ? ' shown' : ''}`} src={`/_m/view/${x.id}`} alt="" onLoad={() => setLoaded(i)} onError={() => cls === 'in' && setTimeout(() => nextRef.current(1), 600)} />;
  };
  return (
    <div className={`slideshow${idle ? ' idle' : ''}${playing ? '' : ' paused'}`} role="dialog" aria-label="Slideshow">
      {prev != null && prev !== at && slide(prev, 'out')}
      {slide(at, 'in')}
      {s.title && at === s.at && prev == null && <h1 className="slide-title">{s.title}</h1>}
      <div className="slide-bar">
        <button type="button" className="icon" aria-label="Previous" onClick={() => nextRef.current(-1)}><SkipBack size={20} /></button>
        <button type="button" className="icon" aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={22} /> : <Play size={22} />}</button>
        <button type="button" className="icon" aria-label="Next" onClick={() => nextRef.current(1)}><SkipForward size={20} /></button>
        <button type="button" className="icon" aria-label="Close slideshow" onClick={stop}><X size={20} /></button>
      </div>
    </div>
  );
}
