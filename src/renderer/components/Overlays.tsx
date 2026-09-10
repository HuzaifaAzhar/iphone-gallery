import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ExportFormat } from '../../shared/types';
import { personName } from '../lib/collections';
import { bytes, count, message, num } from '../lib/format';
import {
  addToAlbum, api, attempt, copy, dismiss, favorite, isFav, patchSettings, pickLibrary, play, removeFromAlbum, renamePerson, rescan, saveAlbums, select, toast, useStore, type Dialog,
} from '../lib/store';
import { Segmented } from './Header';

const shut = () => useStore.setState({ dialog: null });

function Modal({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} className="modal" aria-label={title} onClose={shut} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => { if (e.target === ref.current) shut(); }}>
      <div><h2>{title}</h2>{children}</div>
    </dialog>
  );
}

export function Dialogs() {
  const d = useStore((s) => s.dialog);
  if (!d) return null;
  switch (d.d) {
    case 'export': return <ExportDialog ids={d.ids} />;
    case 'album': return <AlbumDialog ids={d.ids} />;
    case 'settings': return <SettingsDialog />;
    case 'shortcuts': return <Shortcuts />;
    case 'rename': case 'renameAlbum': return <Rename d={d} />;
  }
}

function ExportDialog({ ids }: { ids: number[] }) {
  const byId = useStore((s) => s.byId);
  const list = ids.map((id) => byId.get(id)!).filter(Boolean), hasLive = list.some((a) => a.live), hasEdits = list.some((a) => a.edited);
  const [format, setFormat] = useState<ExportFormat>('current'), [live, setLive] = useState(false);
  const run = () => {
    shut();
    void attempt(async () => {
      const r = await api.exportFiles({ ids, format, live });
      useStore.setState((s) => ({ progress: { ...s.progress, export: undefined } }));
      if (!r) return;
      if (api.web) return toast('Your download is starting');
      const open = { label: 'Open folder', run: () => void api.openExport() };
      if (r.failed.length) toast(`Exported ${num(r.done)}. ${count(r.failed.length, 'item')} could not be exported: ${r.failed[0]}`, { bad: true, action: open });
      else toast(r.cancelled ? `Stopped after ${count(r.done, 'item')}` : `Exported ${count(r.done, 'item')}`, { action: open });
    });
  };
  return (
    <Modal title={`Export ${count(ids.length, 'item')}`}>
      <div className="choices" role="radiogroup" aria-label="Format">
        {([['current', hasEdits ? 'As it looks now' : 'Same files as on the phone', hasEdits ? 'With your iPhone edits, in the file type Apple saved' : 'Exact copies, HEIC stays HEIC'],
          ...(hasEdits ? [['original', 'Unedited originals', 'Exact copies from before any edits']] : []),
          ['jpeg', 'JPEG', 'Photos converted so any app can open them. Videos are copied.']] as [ExportFormat, string, string][]).map(([v, t, n]) => (
          <label key={v}><input type="radio" name="format" checked={format === v} onChange={() => setFormat(v)} /><span><b>{t}</b><small>{n}</small></span></label>
        ))}
      </div>
      {hasLive && <label className="switch"><span>Include the video part of Live Photos</span><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /></label>}
      <footer><button type="button" className="btn" onClick={shut}>Cancel</button><button type="button" className="btn primary" autoFocus onClick={run}>{api.web ? 'Download' : 'Choose folder'}</button></footer>
    </Modal>
  );
}

function AlbumDialog({ ids }: { ids: number[] }) {
  const albums = useStore((s) => s.overlay.albums), [title, setTitle] = useState('');
  const add = (to: string | { title: string }) => { shut(); select([]); void addToAlbum(ids, to); };
  return (
    <Modal title={ids.length ? `Add ${count(ids.length, 'item')} to an album` : 'New album'}>
      {ids.length > 0 && albums.length > 0 && <div className="album-pick">{albums.map((a) => <button key={a.id} type="button" className="nav" onClick={() => add(a.id)}><span>{a.title}</span><small>{num(a.assets.length)}</small></button>)}</div>}
      <form onSubmit={(e) => { e.preventDefault(); if (title.trim()) add({ title: title.trim() }); }}>
        <input type="text" className="field" autoFocus value={title} maxLength={200} placeholder="New album name" aria-label="New album name" onChange={(e) => setTitle(e.target.value)} />
        <p className="hint">Albums you make are kept in this app. The backup doesn’t change.</p>
        <footer><button type="button" className="btn" onClick={shut}>Cancel</button><button type="submit" className="btn primary" disabled={!title.trim()}>Create album</button></footer>
      </form>
    </Modal>
  );
}

function Rename({ d }: { d: Extract<Dialog, { d: 'rename' | 'renameAlbum' }> }) {
  const { manifest, overlay } = useStore();
  const person = d.d === 'rename' ? manifest!.people.find((p) => p.id === d.person)! : null;
  const [name, setName] = useState(person ? personName(overlay, person) ?? '' : overlay.albums.find((a) => a.id === (d as any).id)?.title ?? '');
  const save = () => {
    shut();
    if (person) void attempt(() => renamePerson(person.uuid, name));
    else if (name.trim()) void saveAlbums(overlay.albums.map((a) => (a.id === (d as any).id ? { ...a, title: name.trim() } : a)));
  };
  return (
    <Modal title={person ? 'Name this person' : 'Rename album'}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="text" className="field" autoFocus value={name} maxLength={100} placeholder="Name" aria-label="Name" onChange={(e) => setName(e.target.value)} />
        <footer><button type="button" className="btn" onClick={shut}>Cancel</button><button type="submit" className="btn primary">Save name</button></footer>
      </form>
    </Modal>
  );
}

function SettingsDialog() {
  const { settings, manifest, hasPasscode, progress } = useStore();
  const [size, setSize] = useState<number | null>(null), [code, setCode] = useState(''), [current, setCurrent] = useState(''), [editing, setEditing] = useState(false), [wrong, setWrong] = useState('');
  const measure = () => void api.cacheSize().then(setSize);
  useEffect(measure, [progress.prepare === undefined]);
  const savePass = async (next: string | null) => {
    try {
      if (!(await api.setPasscode(hasPasscode ? current : null, next))) return setWrong('The current passcode is not right.');
      useStore.setState({ hasPasscode: !!next }); setEditing(false); setCode(''); setCurrent(''); setWrong('');
      toast(next ? 'Passcode set for Hidden' : 'Passcode removed');
    } catch (e) { setWrong(message(e)); }
  };
  return (
    <Modal title="Settings">
      <section><h3>Appearance</h3><Segmented label="Theme" value={settings.theme} options={[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]} onChange={(theme) => void patchSettings({ theme })} /></section>
      <section><h3>Backup</h3>{!api.web && <p className="path">{manifest?.root}</p>}
        <div className="row">{!api.web && <button type="button" className="btn" onClick={() => { shut(); void pickLibrary(); }}>Open another backup</button>}<button type="button" className="btn" onClick={() => { shut(); void rescan(); }}>Scan again</button></div>
        <p className="hint">The app only reads the backup. Favorites, albums and names you add are saved separately.</p></section>
      <section><h3>Hidden items</h3>
        {!editing ? <div className="row"><button type="button" className="btn" onClick={() => setEditing(true)}>{hasPasscode ? 'Change or remove passcode' : 'Set a passcode'}</button></div>
          : <form onSubmit={(e) => { e.preventDefault(); void savePass(code); }}>
            {hasPasscode && <input type="password" className="field" value={current} placeholder="Current passcode" aria-label="Current passcode" onChange={(e) => setCurrent(e.target.value)} />}
            <input type="password" className="field" value={code} placeholder="New passcode" aria-label="New passcode" onChange={(e) => setCode(e.target.value)} />
            {wrong && <p className="bad" role="alert">{wrong}</p>}
            <div className="row"><button type="submit" className="btn primary" disabled={code.length < 4}>Set passcode</button>{hasPasscode && <button type="button" className="btn" onClick={() => void savePass(null)}>Remove passcode</button>}</div>
          </form>}
        <p className="hint">This locks the Hidden view in this app. The files themselves stay unencrypted in the backup folder.</p></section>
      <section><h3>Thumbnails</h3>
        <p>{size == null ? 'Checking size' : `${bytes(size)} used`}</p>
        <div className="row">{progress.prepare ? <button type="button" className="btn" onClick={() => void api.cancel('prepare')}>Stop at {num(progress.prepare.done)} of {num(progress.prepare.total)}</button>
          : <button type="button" className="btn" onClick={() => void attempt(async () => { const failed = await api.prepare(); useStore.setState((s) => ({ progress: { ...s.progress, prepare: undefined } })); if (failed) toast(`${count(failed, 'thumbnail')} could not be made`, { bad: true }); })}>Prepare all now</button>}
          <button type="button" className="btn" onClick={() => void attempt(async () => { await api.clearCache(); measure(); })}>Clear</button></div>
        <p className="hint">Sharp thumbnails are made as you scroll. Preparing them all takes a while but makes every view sharp straight away.</p></section>
    </Modal>
  );
}

const KEYS: [string, string][] = [['Ctrl F', 'Search'], ['Ctrl A', 'Select everything in view'], ['Shift click', 'Select a range'], ['Space', 'Select the focused item, or play a video'], ['Enter', 'Open'], ['← →', 'Previous and next'], ['F', 'Favorite'], ['I', 'Info'],
  ['O', 'Switch between original and edited'], ['R', 'Rotate the view'], ['+  −  0', 'Zoom in, out, reset'], ['Ctrl C', 'Copy photo'], ['Ctrl E', 'Export'], ['F11', 'Full screen'], ['Alt ←', 'Back'], ['Ctrl Shift B', 'Blur photos while someone is looking'], ['Esc', 'Close or clear selection'], ['?', 'This list']];
function Shortcuts() {
  return <Modal title="Keyboard shortcuts"><dl className="keys">{KEYS.map(([k, t]) => <div key={k}><dt>{k}</dt><dd>{t}</dd></div>)}</dl><footer><button type="button" className="btn primary" autoFocus onClick={shut}>Close</button></footer></Modal>;
}

export function ContextMenu() {
  const m = useStore((s) => s.menu), { byId, overlay, route, viewer } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!m) return;
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.min(m.x, innerWidth - r.width - 8), y: Math.min(m.y, innerHeight - r.height - 8) });
    ref.current!.querySelector('button')?.focus();
    const close = (e: Event) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) useStore.setState({ menu: null }); };
    addEventListener('pointerdown', close); addEventListener('wheel', close); addEventListener('blur', close);
    return () => { removeEventListener('pointerdown', close); removeEventListener('wheel', close); removeEventListener('blur', close); };
  }, [m]);
  if (!m) return null;
  const one = m.ids.length === 1 ? byId.get(m.ids[0])! : null, fav = m.ids.every((id) => isFav(overlay, byId.get(id)!));
  const item = (label: string, fn: () => void) => <button type="button" role="menuitem" onClick={() => { useStore.setState({ menu: null }); fn(); }}>{label}</button>;
  return (
    <div ref={ref} className="menu" role="menu" style={{ left: pos.x || m.x, top: pos.y || m.y }} onKeyDown={(e) => {
      e.stopPropagation();
      const all = [...ref.current!.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') useStore.setState({ menu: null });
      if (e.key === 'ArrowDown') all[(i + 1) % all.length].focus();
      if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length].focus();
    }}>
      {item(fav ? 'Remove from favorites' : 'Add to favorites', () => void favorite(m.ids, !fav))}
      {item('Add to album', () => useStore.setState({ dialog: { d: 'album', ids: m.ids } }))}
      {route.v === 'mine' && !viewer && item('Remove from this album', () => void removeFromAlbum(route.id, m.ids))}
      <hr />
      {item('Export', () => useStore.setState({ dialog: { d: 'export', ids: m.ids } }))}
      {one && !one.video && item('Copy photo', () => void copy(one.id))}
      {m.ids.length > 1 && item('Play slideshow', () => play(m.ids))}
      {one && !api.web && <><hr />{item('Show in folder', () => void attempt(() => api.reveal(one.id)))}{item('Open in another app', () => void attempt(() => api.openWith(one.id)))}</>}
    </div>
  );
}

export function SelectionBar() {
  const { selected, byId, overlay, route } = useStore();
  if (!selected.size) return null;
  const ids = [...selected], fav = ids.every((id) => isFav(overlay, byId.get(id)!)), size = ids.reduce((s, id) => s + (byId.get(id)?.size ?? 0), 0);
  return (
    <div className="selection" role="toolbar" aria-label="Selected items">
      <b>{num(ids.length)} selected</b><small>{bytes(size)}</small>
      <button type="button" className="btn" onClick={() => void favorite(ids, !fav)}>{fav ? 'Unfavorite' : 'Favorite'}</button>
      <button type="button" className="btn" onClick={() => useStore.setState({ dialog: { d: 'album', ids } })}>Add to album</button>
      {route.v === 'mine' && <button type="button" className="btn" onClick={() => void removeFromAlbum(route.id, ids)}>Remove from album</button>}
      <button type="button" className="btn wide-only" onClick={() => play(ids)}>Slideshow</button>
      <button type="button" className="btn primary" onClick={() => useStore.setState({ dialog: { d: 'export', ids } })}>Export</button>
      <button type="button" className="btn" onClick={() => select([])}>Done</button>
    </div>
  );
}

export function Toasts() {
  const { toasts, progress } = useStore();
  const p = progress.export ?? progress.prepare;
  return (
    <div className="toasts" role="status">
      {p && <div className="toast"><span>{p.label}</span><progress value={p.done} max={p.total} aria-label={p.label} /><button type="button" onClick={() => void api.cancel(p.job as 'export' | 'prepare')}>Stop</button></div>}
      {toasts.map((t) => <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}><span>{t.text}</span>{t.action && <button type="button" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}<button type="button" onClick={() => dismiss(t.id)}>Dismiss</button></div>)}
    </div>
  );
}
