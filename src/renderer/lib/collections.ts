import { useMemo } from 'react';
import type { Asset, Manifest, MediaType, Overlay } from '../../shared/types';
import { count, monthOnly } from './format';
import { isFav, useStore, type Filters, type Route } from './store';

export const TYPES: { id: MediaType; label: string }[] = [
  { id: 'video', label: 'Videos' }, { id: 'selfie', label: 'Selfies' }, { id: 'live', label: 'Live Photos' }, { id: 'portrait', label: 'Portrait' },
  { id: 'cinematic', label: 'Cinematic' }, { id: 'panorama', label: 'Panoramas' }, { id: 'timelapse', label: 'Time-lapse' }, { id: 'slomo', label: 'Slo-mo' },
  { id: 'screenshot', label: 'Screenshots' }, { id: 'recording', label: 'Screen recordings' }, { id: 'animated', label: 'Animated' }, { id: 'raw', label: 'RAW' },
];

export interface Derived { live: Asset[]; types: Map<string, number>; apps: { name: string; n: number }[]; edited: number; favs: number; trash: number; today: Asset[]; }
let memo: { m: Manifest; o: Overlay; d: Derived } | null = null;
/** Counts for the sidebar. Everything here leaves out recently deleted items. */
export function derive(m: Manifest, o: Overlay): Derived {
  if (memo?.m === m && memo.o === o) return memo.d;
  const live = memo?.m === m ? memo.d.live : m.assets.filter((a) => !a.trashed);
  const types = new Map<string, number>(), apps = new Map<string, number>();
  let edited = 0, favs = 0;
  const now = new Date(), md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const today: Asset[] = [];
  for (const a of live) {
    for (const t of a.types) types.set(t, (types.get(t) ?? 0) + 1);
    if (a.app) apps.set(a.app, (apps.get(a.app) ?? 0) + 1);
    if (a.edited) edited++;
    if (isFav(o, a)) favs++;
    if (new Date(a.t).toISOString().slice(5, 10) === md) today.push(a);
  }
  const d = { live, types, edited, favs, today, trash: m.assets.length - live.length, apps: [...apps].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
  memo = { m, o, d };
  return d;
}

export const personName = (o: Overlay, p: { uuid: string; name: string | null }) => o.people[p.uuid] ?? p.name;

export interface Collection { title: string; note?: string; assets: Asset[]; group: 'month' | 'none'; }
export function resolve(r: Route, m: Manifest, o: Overlay, byId: Map<number, Asset>, hidden: Asset[] | null): Collection {
  const d = derive(m, o);
  const pick = (ids: number[]) => ids.map((id) => byId.get(id)).filter((a): a is Asset => !!a && !a.trashed && !a.hidden);
  const dated = (ids: number[]) => pick(ids).sort((a, b) => b.t - a.t);
  switch (r.v) {
    case 'favorites': return { title: 'Favorites', assets: d.live.filter((a) => isFav(o, a)), group: 'month' };
    case 'recent': return { title: 'Recently saved', note: 'In the order they were added to the phone', assets: [...d.live].sort((a, b) => b.added - a.added).slice(0, 2000), group: 'none' };
    case 'trash': return { title: 'Recently deleted', note: 'Deleted on the phone but still in this backup', assets: m.assets.filter((a) => a.trashed), group: 'none' };
    case 'type': return { title: TYPES.find((t) => t.id === r.id)!.label, assets: d.live.filter((a) => a.types.includes(r.id)), group: 'month' };
    case 'edited': return { title: 'Edited', assets: d.live.filter((a) => a.edited), group: 'month' };
    case 'app': return { title: r.id, assets: d.live.filter((a) => a.app === r.id), group: 'month' };
    case 'place': return { title: r.id, assets: d.live.filter((a) => (r.city ? a.city : a.country) === r.id), group: 'month' };
    case 'album': { const a = m.albums.find((x) => x.id === r.id); return { title: a?.title ?? 'Album', assets: a ? dated(a.assets) : [], group: 'month' }; }
    case 'mine': {
      const a = o.albums.find((x) => x.id === r.id), set = new Set(a?.assets);
      return { title: a?.title ?? 'Album', assets: d.live.filter((x) => set.has(x.uuid)), group: 'month' };
    }
    case 'person': { const p = m.people.find((x) => x.id === r.id); return { title: (p && personName(o, p)) ?? 'Unnamed person', assets: p ? dated(p.assets) : [], group: 'month' }; }
    case 'memory': { const x = m.memories.find((y) => y.id === r.id); return { title: x?.title ?? 'Memory', note: x?.subtitle, assets: x ? pick(x.assets) : [], group: 'none' }; }
    case 'today': return { title: 'On this day', note: `${new Date().getDate()} ${monthOnly(new Date().toISOString().slice(0, 7))} in earlier years`, assets: d.today, group: 'month' };
    case 'hidden': return { title: 'Hidden', assets: (hidden ?? []).filter((a) => !a.trashed), group: 'month' };
    default: return { title: 'Library', assets: d.live, group: 'month' };
  }
}

export function applyFilters(list: Asset[], f: Filters, o: Overlay) {
  if (f.kind === 'all' && f.source === 'all' && !f.favorites && !f.edited && f.screenshots) return list;
  return list.filter((a) => (f.kind === 'all' || a.video === (f.kind === 'videos'))
    && (f.source === 'all' || (f.source === 'apps' ? !!a.app : !a.app && !a.types.includes('screenshot') && !a.types.includes('recording')))
    && (!f.favorites || isFav(o, a)) && (!f.edited || a.edited)
    && (f.screenshots || !(a.types.includes('screenshot') || a.types.includes('recording'))));
}

export function useCollection(route: Route): Collection {
  const { manifest, overlay, byId, hidden, filters, settings } = useStore();
  const base = useMemo(() => resolve(route, manifest!, overlay, byId, hidden), [route, manifest, overlay, byId, hidden]);
  return useMemo(() => {
    let assets = applyFilters(base.assets, filters, overlay);
    if (!settings.newestFirst && base.group !== 'none') assets = [...assets].reverse();
    return { ...base, assets };
  }, [base, filters, overlay, settings.newestFirst]);
}

/** The best-looking photo in a set, by Apple's own score, with favorites first. */
export function cover(assets: Asset[], o: Overlay): Asset | undefined {
  let best: Asset | undefined, top = -Infinity;
  for (const a of assets) {
    if (a.missing) continue;
    const s = a.score + (isFav(o, a) ? 1 : 0) - (a.types.includes('screenshot') ? 1 : 0) - (a.video ? 0.3 : 0);
    if (s > top) { top = s; best = a; }
  }
  return best;
}
export const describe = (list: Asset[]) => {
  const v = list.filter((a) => a.video).length, p = list.length - v;
  return [p && count(p, 'photo'), v && count(v, 'video')].filter(Boolean).join(', ') || 'No items';
};
