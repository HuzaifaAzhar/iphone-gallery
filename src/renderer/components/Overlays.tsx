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

