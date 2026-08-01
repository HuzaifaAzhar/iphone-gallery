import { EyeOff, LockKeyhole, PawPrint, Play, User } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Asset, Person } from '../../shared/types';
import { Grid } from '../components/Grid';
import { Header, TileControls } from '../components/Header';
import { SearchBox } from '../components/Sidebar';
import { Thumb } from '../components/Thumb';
import { cover, derive, describe, personName, resolve } from '../lib/collections';
import { bytes, count, message, num } from '../lib/format';
import { api, go, openViewer, play, unlock, useStore, type Route } from '../lib/store';
import { CollectionView } from './Library';

export function Memories() {
  const { memories } = useStore((s) => s.manifest!), byId = useStore((s) => s.byId), overlay = useStore((s) => s.overlay);
  return (
    <>
      <Header title="Memories" note="Made by your iPhone" />
      <div className="scroller memories">
        {!memories.length && <p className="empty">The phone hadn’t made any memories when this backup was taken.</p>}
        {memories.map((m) => {
          const list = m.assets.map((id) => byId.get(id)).filter((a): a is Asset => !!a);
          const c = (m.key != null && byId.get(m.key)) || cover(list, overlay);
          return (
            <div key={m.id} className="memory">
              <button type="button" className="fill" onClick={() => go({ v: 'memory', id: m.id })}>
                {c && <Thumb a={c} px={420} />}<span className="on-photo"><b>{m.title}</b><small>{m.subtitle}</small></span>
              </button>
              <button type="button" className="play" aria-label={`Play ${m.title}`} title="Play" onClick={() => play(m.assets, m.title)}><Play size={18} fill="currentColor" strokeWidth={0} /></button>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function Face({ p, size }: { p: Person; size: number }) {
  const [bad, setBad] = useState(false);
  return <span className="face" style={{ width: size, height: size }}>{bad ? (p.pet ? <PawPrint /> : <User />) : <img src={`/_m/face/${p.id}`} alt="" onError={() => setBad(true)} />}</span>;
}

export function People() {
  const { people } = useStore((s) => s.manifest!), overlay = useStore((s) => s.overlay);
  const [all, setAll] = useState(false);
  const known = people.filter((p) => p.confirmed || personName(overlay, p)), others = people.filter((p) => !known.includes(p));
  const card = (p: Person) => (
    <button key={p.id} type="button" className="person" onClick={() => go({ v: 'person', id: p.id })}>
      <Face p={p} size={128} /><b>{personName(overlay, p) ?? <i>Add a name</i>}</b><small>{num(p.assets.length)}</small>
    </button>
  );
  return (
    <>
      <Header title="People and pets" note="Found by your iPhone. Names you add stay in this app." />
      <div className="scroller pad">
        {!people.length && <p className="empty">This backup has no people recorded.</p>}
        <div className="people">{known.map(card)}</div>
        {others.length > 0 && !all && <button type="button" className="btn" onClick={() => setAll(true)}>Show {count(others.length, 'more face')}</button>}
        {all && <><h2 className="sub">Other faces</h2><div className="people">{others.map(card)}</div></>}
      </div>
    </>
  );
}

export function Albums() {
  const { manifest, overlay, byId } = useStore();
  const m = manifest!;
  const card = (to: Route, title: string) => {
    const { assets } = resolve(to, m, overlay, byId, null), c = cover(assets, overlay);
    return (
      <button key={JSON.stringify(to)} type="button" className="album" onClick={() => go(to)}>
        <span className="square">{c && <Thumb a={c} px={220} />}</span><b>{title}</b><small>{num(assets.length)}</small>
      </button>
    );
  };
  return (
    <>
      <Header title="Albums"><button type="button" className="btn" onClick={() => useStore.setState({ dialog: { d: 'album', ids: [] } })}>New album</button></Header>
      <div className="scroller pad">
        {overlay.albums.length > 0 && <><h2 className="sub">Made in this app</h2><div className="albums">{overlay.albums.map((a) => card({ v: 'mine', id: a.id }, a.title))}</div></>}
        <h2 className="sub">From your iPhone</h2><div className="albums">{m.albums.map((a) => card({ v: 'album', id: a.id }, a.title))}</div>
        <h2 className="sub">Saved from apps</h2><div className="albums">{derive(m, overlay).apps.map((a) => card({ v: 'app', id: a.name }, a.name))}</div>
      </div>
    </>
  );
}

export function Hidden() {
  const hidden = useStore((s) => s.hidden), locked = useStore((s) => s.hasPasscode), n = useStore((s) => s.manifest!.hiddenCount);
  const [code, setCode] = useState(''), [wrong, setWrong] = useState(false);
  const route = useMemo(() => ({ v: 'hidden' }) as const, []);
  if (hidden) return <CollectionView route={route} />;
  return (
    <>
      <Header title="Hidden" />
      <form className="gate" onSubmit={async (e) => { e.preventDefault(); if (!(await unlock(locked ? code : null))) { setWrong(true); setCode(''); } }}>
        {locked ? <LockKeyhole size={34} strokeWidth={1.4} /> : <EyeOff size={34} strokeWidth={1.4} />}
        <p>{count(n, 'item was', 'items were')} hidden on the phone. They stay out of the library, search, people and memories.</p>
        {locked && <input type="password" autoFocus value={code} aria-label="Passcode" placeholder="Passcode" onChange={(e) => { setCode(e.target.value); setWrong(false); }} />}
        {wrong && <p className="bad" role="alert">That passcode is not right.</p>}
        <button type="submit" className="btn primary" disabled={!n || (locked && !code)}>Show hidden items</button>
      </form>
    </>
  );
}

export function Duplicates() {
  const [groups, setGroups] = useState<number[][] | null>(null), [error, setError] = useState('');
  const byId = useStore((s) => s.byId), p = useStore((s) => s.progress.load);
  useEffect(() => { let on = true; api.duplicates().then((g) => on && setGroups(g), (e) => on && setError(message(e))); return () => { on = false; }; }, []);
  const extra = groups?.reduce((s, g) => s + g.slice(1).reduce((n, id) => n + (byId.get(id)?.size ?? 0), 0), 0) ?? 0;
  return (
    <>
      <Header title="Duplicates" note={groups?.length ? `${count(groups.length, 'set')} of identical files, ${bytes(extra)} in extra copies` : undefined} />
      <div className="scroller pad">
        {error && <p className="empty">{error}</p>}
        {!groups && !error && <p className="empty">{p?.label === 'Comparing files' ? `Comparing files, ${num(p.done)} of ${num(p.total)}` : 'Comparing files'}</p>}
        {groups?.length === 0 && <p className="empty">No identical files. Every photo in the library is a different file.</p>}
        {groups?.map((g) => (
          <div key={g[0]} className="dup">
            {g.map((id, i) => { const a = byId.get(id)!; return <button key={id} type="button" className="square" aria-label={a.name} onClick={() => openViewer(g, i)}><Thumb a={a} px={180} /></button>; })}
            <p>{count(g.length, 'copy', 'copies')}<br /><small>{bytes(byId.get(g[0])!.size)} each</small></p>
          </div>
        ))}
      </div>
    </>
  );
}

const IDEAS = ['beach', 'food', 'car', 'receipt', 'sunset', 'cat', 'document', 'mountain', 'graduation', 'selfies'];
export function SearchView() {
  const search = useStore((s) => s.search), byId = useStore((s) => s.byId), { tile, squareTiles } = useStore((s) => s.settings), full = useStore((s) => s.manifest!.hasSearchIndex);
  const [r, setR] = useState<{ ids: number[]; suggestions: any[] } | null>(null), [error, setError] = useState('');
  const empty = !search.text.trim() && !search.chips.length;
  useEffect(() => {
    if (empty) { setR(null); return; }
    let on = true;
    const t = setTimeout(() => api.search({ text: search.text, chips: search.chips.map((c) => c.gid) }).then((x) => { if (on) { setR(x); setError(''); } }, (e) => on && setError(message(e))), 90);
    return () => { on = false; clearTimeout(t); };
  }, [search, empty]);
  const assets = useMemo(() => (r?.ids ?? []).map((id) => byId.get(id)).filter((a): a is Asset => !!a), [r, byId]);
  return (
    <>
      <Header title="Search" note={r && !empty ? describe(assets) : undefined}><TileControls /></Header>
      <div className="search-row"><SearchBox /></div>
      <div className="chips">
        {search.chips.map((c) => <button key={c.gid} type="button" className="chip on" title="Remove" onClick={() => useStore.setState({ search: { ...search, chips: search.chips.filter((x) => x !== c) } })}><small>{c.kind}</small>{c.label}</button>)}
        {!empty && r?.suggestions.map((h) => <button key={h.gid} type="button" className="chip" onClick={() => useStore.setState({ search: { text: '', chips: [...search.chips, h] } })}><small>{h.kind}</small>{h.label} <em>{num(h.count)}</em></button>)}
        {empty && IDEAS.map((w) => <button key={w} type="button" className="chip" onClick={() => useStore.setState({ search: { text: w, chips: [] } })}>{w}</button>)}
      </div>
      {error ? <p className="empty">{error}</p>
        : empty ? <p className="empty">Search for {full ? 'what is in a photo, words written in it, a person, place, date, app or file name' : 'a place, date, app, album or file name'}. Words combine, so “paris 2024” finds both.</p>
        : r && !assets.length ? <p className="empty">No matches. Try fewer words or a more general one.</p>
        : r && <Grid id={`search-${search.text}-${search.chips.map((c) => c.gid)}`} key={`${search.text}-${search.chips.map((c) => c.gid)}`} assets={assets} group="month" square={squareTiles} tile={tile} />}
    </>
  );
}
