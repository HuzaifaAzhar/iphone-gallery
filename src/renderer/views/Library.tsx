import { Play } from 'lucide-react';
import { useMemo } from 'react';
import { FilterMenu, Header, Segmented, TileControls } from '../components/Header';
import { Grid } from '../components/Grid';
import { Thumb } from '../components/Thumb';
import { cover, describe, useCollection } from '../lib/collections';
import { count, monthOnly } from '../lib/format';
import { monthKey } from '../lib/layout';
import { deleteAlbum, play, routeKey, useStore, type LibraryMode, type Route } from '../lib/store';
import type { Asset } from '../../shared/types';

const setMode = (mode: LibraryMode) => useStore.setState({ mode });

export function Library() {
  const mode = useStore((s) => s.mode), { tile, squareTiles } = useStore((s) => s.settings);
  const c = useCollection(useMemo(() => ({ v: 'library' }) as const, []));
  return (
    <>
      <Header title="Library">
        <Segmented label="View" value={mode} options={[['years', 'Years'], ['months', 'Months'], ['days', 'Days'], ['all', 'All']]} onChange={setMode} />
        {(mode === 'all' || mode === 'days') && <TileControls shape={mode === 'all'} />}
        <FilterMenu />
      </Header>
      {mode === 'all' && <Grid key="all" id="library-all" assets={c.assets} group="month" square={squareTiles} tile={tile} />}
      {mode === 'days' && <Grid key="days" id="library-days" assets={c.assets} group="day" square={false} tile={Math.max(tile, 120)} />}
      {mode === 'years' && <Years assets={c.assets} />}
      {mode === 'months' && <Months assets={c.assets} />}
    </>
  );
}

function split(assets: Asset[], n: number) {
  const out = new Map<string, Asset[]>();
  for (const a of assets) { const k = monthKey(a.t).slice(0, n); (out.get(k) ?? out.set(k, []).get(k)!).push(a); }
  return [...out];
}
function open(mode: LibraryMode, month: string) { useStore.setState({ mode, jump: { month } }); }

function Years({ assets }: { assets: Asset[] }) {
  const overlay = useStore((s) => s.overlay);
  const years = useMemo(() => split(assets, 4), [assets]);
  return (
    <div className="scroller years">
      {years.map(([y, list]) => { const c = cover(list, overlay); return (
        <button key={y} type="button" className="year" onClick={() => open('months', y)}>
          {c && <Thumb a={c} px={600} />}<span className="on-photo"><b>{y}</b><small>{describe(list)}</small></span>
        </button>); })}
    </div>
  );
}

function Months({ assets }: { assets: Asset[] }) {
  const overlay = useStore((s) => s.overlay), jump = useStore((s) => s.jump);
  const years = useMemo(() => split(assets, 4).map(([y, l]) => [y, split(l, 7)] as const), [assets]);
  return (
    <div className="scroller months">
      {years.map(([y, months]) => (
        <section key={y} ref={(el) => { if (el && jump?.month === y) { el.scrollIntoView(); queueMicrotask(() => useStore.setState({ jump: null })); } }}>
          <h2>{y}</h2>
          <div className="month-cards">
            {months.map(([k, list]) => { const c = cover(list, overlay); return (
              <button key={k} type="button" className="month" onClick={() => open('all', k)}>
                {c && <Thumb a={c} px={300} />}<span className="on-photo"><b>{monthOnly(k)}</b><small>{count(list.length, 'item')}</small></span>
              </button>); })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function CollectionView({ route }: { route: Route }) {
  const { tile, squareTiles } = useStore((s) => s.settings);
  const c = useCollection(route);
  const person = useStore((s) => (route.v === 'person' ? s.manifest!.people.find((p) => p.id === route.id) : undefined));
  const ids = useMemo(() => c.assets.map((a) => a.id), [c.assets]);
  return (
    <>
      <Header title={c.title} note={c.note ?? describe(c.assets)}>
        {person && <button type="button" className="btn" onClick={() => useStore.setState({ dialog: { d: 'rename', person: person.id } })}>Name</button>}
        {route.v === 'mine' && <button type="button" className="btn" onClick={() => useStore.setState({ dialog: { d: 'renameAlbum', id: route.id } })}>Rename</button>}
        {route.v === 'mine' && <button type="button" className="btn" onClick={() => void deleteAlbum(route.id)}>Delete album</button>}
        {ids.length > 0 && <button type="button" className="icon" aria-label="Play slideshow" title="Play slideshow" onClick={() => play(ids, c.title)}><Play size={18} /></button>}
        <TileControls />
        <FilterMenu />
      </Header>
      <Grid key={routeKey(route)} id={routeKey(route)} assets={c.assets} group={c.group} square={squareTiles && route.v !== 'memory'} tile={route.v === 'memory' ? Math.max(tile, 200) : tile} />
    </>
  );
}
