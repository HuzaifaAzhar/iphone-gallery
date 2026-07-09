import {
  Aperture, AppWindow, BookImage, CalendarHeart, Clock, Copy, EyeOff, Film, FolderHeart, Heart, Images, LayoutGrid, LogOut, MapPin, Monitor, Pencil, Plus,
  ScanFace, Search, Settings, Smartphone, Sparkles, SquareUserRound, SunMedium, Timer, Trash2, User, Video, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { MediaType } from '../../shared/types';
import { derive, TYPES } from '../lib/collections';
import { num } from '../lib/format';
import { api, go, routeKey, signOut, useStore, type Route } from '../lib/store';

const ICON: Record<MediaType, LucideIcon> = {
  video: Video, selfie: SquareUserRound, live: SunMedium, portrait: ScanFace, cinematic: Film, panorama: Images, timelapse: Timer, slomo: Clock,
  screenshot: Smartphone, recording: Monitor, animated: Sparkles, raw: Aperture,
};

function Item({ to, icon: Icon, label, n }: { to: Route; icon: LucideIcon; label: string; n?: number }) {
  const on = useStore((s) => routeKey(s.route) === routeKey(to));
  return (
    <button type="button" className="nav" aria-current={on ? 'page' : undefined} onClick={() => go(to)}>
      <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{n != null && <small>{num(n)}</small>}
    </button>
  );
}

export function SearchBox() {
  const search = useStore((s) => s.search), on = useStore((s) => s.route.v === 'search');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'f' && !useStore.getState().viewer) { e.preventDefault(); ref.current?.focus(); ref.current?.select(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const update = (text: string) => { useStore.setState({ search: { ...search, text } }); if (text) go({ v: 'search' }); };
  return (
    <div className="search">
      <Search size={15} />
      <input ref={ref} type="text" value={search.text} placeholder="Search" aria-label="Search photos" spellCheck={false}
        onFocus={() => { if (!on && (search.text || search.chips.length)) go({ v: 'search' }); }} onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { update(''); ref.current?.blur(); } if (e.key === 'Backspace' && !search.text && search.chips.length) useStore.setState({ search: { text: '', chips: search.chips.slice(0, -1) } }); }} />
      {(search.text || (on && search.chips.length > 0)) && <button type="button" aria-label="Clear search" onClick={() => { useStore.setState({ search: { text: '', chips: [] } }); ref.current?.focus(); }}><X size={14} /></button>}
    </div>
  );
}

export function Sidebar() {
  const m = useStore((s) => s.manifest!), o = useStore((s) => s.overlay), sheet = useStore((s) => s.sheet);
  const d = derive(m, o);
  return (
    <aside className={sheet ? 'sidebar open' : 'sidebar'}>
      <div className="side-top"><SearchBox /></div>
      <nav className="scroller" aria-label="Collections">
        <Item to={{ v: 'library' }} icon={Images} label="Library" n={d.live.length} />
        <Item to={{ v: 'favorites' }} icon={Heart} label="Favorites" n={d.favs} />
        <Item to={{ v: 'memories' }} icon={BookImage} label="Memories" n={m.memories.length} />
        <Item to={{ v: 'people' }} icon={User} label="People and pets" />
        <Item to={{ v: 'map' }} icon={MapPin} label="Places" />
        <Item to={{ v: 'today' }} icon={CalendarHeart} label="On this day" n={d.today.length} />
        <Item to={{ v: 'recent' }} icon={Clock} label="Recently saved" />

        <h3>Albums <button type="button" aria-label="New album" title="New album" onClick={() => useStore.setState({ dialog: { d: 'album', ids: [] } })}><Plus size={15} /></button></h3>
        <Item to={{ v: 'albums' }} icon={FolderHeart} label="All albums" />
        {o.albums.map((a) => <Item key={a.id} to={{ v: 'mine', id: a.id }} icon={FolderHeart} label={a.title} n={a.assets.length} />)}

        <h3>Media types</h3>
        {TYPES.filter((t) => d.types.get(t.id)).map((t) => <Item key={t.id} to={{ v: 'type', id: t.id }} icon={ICON[t.id]} label={t.label} n={d.types.get(t.id)} />)}

        {d.apps.length > 0 && <h3>Saved from apps</h3>}
        {d.apps.slice(0, 8).map((a) => <Item key={a.name} to={{ v: 'app', id: a.name }} icon={AppWindow} label={a.name} n={a.n} />)}

        <h3>Utilities</h3>
        <Item to={{ v: 'edited' }} icon={Pencil} label="Edited" n={d.edited} />
        <Item to={{ v: 'duplicates' }} icon={Copy} label="Duplicates" />
        <Item to={{ v: 'hidden' }} icon={EyeOff} label="Hidden" />
        <Item to={{ v: 'trash' }} icon={Trash2} label="Recently deleted" n={d.trash} />
      </nav>
      <div className="side-foot">
        <button type="button" className="nav" onClick={() => useStore.setState({ dialog: { d: 'settings' } })}><Settings size={17} strokeWidth={1.8} /><span>Settings</span></button>
        {api.web && <button type="button" className="nav" onClick={() => void signOut()}><LogOut size={17} strokeWidth={1.8} /><span>Sign out</span></button>}
      </div>
    </aside>
  );
}

/** Phone navigation: the four most used places, with everything else in a sheet. */
export function Tabs() {
  const v = useStore((s) => s.route.v), sheet = useStore((s) => s.sheet);
  const tab = (to: 'library' | 'memories' | 'search', Icon: LucideIcon, label: string) => (
    <button type="button" aria-current={v === to && !sheet ? 'page' : undefined} onClick={() => go({ v: to })}><Icon size={22} strokeWidth={1.8} />{label}</button>
  );
  return (
    <nav className="tabs" aria-label="Main">
      {tab('library', Images, 'Library')}{tab('memories', BookImage, 'Memories')}{tab('search', Search, 'Search')}
      <button type="button" aria-expanded={sheet} aria-current={sheet || !['library', 'memories', 'search'].includes(v) ? 'page' : undefined} onClick={() => useStore.setState({ sheet: !sheet })}><LayoutGrid size={22} strokeWidth={1.8} />Collections</button>
    </nav>
  );
}
