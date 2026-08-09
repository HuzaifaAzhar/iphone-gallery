import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import Supercluster from 'supercluster';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-50m.json';
import { FilterMenu, Header } from '../components/Header';
import { useCollection } from '../lib/collections';
import { count, num } from '../lib/format';
import { go, openViewer, patchSettings, useStore } from '../lib/store';

const land = feature(world as any, (world as any).objects.countries) as any;

/** The base map is drawn from bundled outlines, so nothing leaves the PC unless street maps are turned on. */
export function baseMap(el: HTMLElement, online: boolean, options: L.MapOptions = {}) {
  const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
  const map = L.map(el, { preferCanvas: true, zoomControl: false, attributionControl: online, worldCopyJump: true, minZoom: 2, maxZoom: 18, ...options });
  if (online) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors', className: 'osm' }).addTo(map);
  else L.geoJSON(land, { interactive: false, style: { fillColor: v('--land'), fillOpacity: 1, color: v('--coast'), weight: 1 } }).addTo(map);
  return map;
}

export function MapView() {
  const online = useStore((s) => s.settings.onlineMaps), theme = useStore((s) => s.settings.theme);
  const c = useCollection(useMemo(() => ({ v: 'library' }) as const, []));
  const located = useMemo(() => c.assets.filter((a) => a.lat != null), [c.assets]);
  const el = useRef<HTMLDivElement>(null), view = useRef<{ center: L.LatLng; zoom: number } | null>(null);
  const [tab, setTab] = useState<string | null>(null);

  const places = useMemo(() => {
    const out = new Map<string, { n: number; cities: Map<string, number> }>();
    for (const a of located) {
      if (!a.country) continue;
      const p = out.get(a.country) ?? out.set(a.country, { n: 0, cities: new Map() }).get(a.country)!;
      p.n++;
      if (a.city) p.cities.set(a.city, (p.cities.get(a.city) ?? 0) + 1);
    }
    return [...out].sort((a, b) => b[1].n - a[1].n);
  }, [located]);

  useEffect(() => {
    const map = baseMap(el.current!, online);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    const index = new Supercluster<{ i: number }>({ radius: 70, maxZoom: 17 }).load(located.map((a, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [a.lon!, a.lat!] } })));
    const layer = L.layerGroup().addTo(map);
    const draw = () => {
      const b = map.getBounds().pad(0.2);
      layer.clearLayers();
      for (const f of index.getClusters([Math.max(-180, b.getWest()), Math.max(-85, b.getSouth()), Math.min(180, b.getEast()), Math.min(85, b.getNorth())], Math.round(map.getZoom()))) {
        const p = f.properties as any, [lon, lat] = f.geometry.coordinates;
        const lead = located[p.cluster ? index.getLeaves(p.cluster_id, 1)[0].properties.i : p.i], n = p.cluster ? p.point_count : 1;
        const html = `<span class="pin"><img src="/_m/tiny/${lead.id}" alt="" />${n > 1 ? `<b>${num(n)}</b>` : ''}</span>`;
        L.marker([lat, lon], { icon: L.divIcon({ html, className: '', iconSize: [52, 52] }), alt: count(n, 'item'), keyboard: true })
          .on('click', () => {
            const leaves = p.cluster ? index.getLeaves(p.cluster_id, Infinity).map((x) => x.properties.i) : [p.i];
            const next = p.cluster ? index.getClusterExpansionZoom(p.cluster_id) : 99;
            if (next <= 16 && leaves.length > 1) map.flyTo([lat, lon], Math.max(next, map.getZoom() + 2), { duration: 0.6 });
            else openViewer(leaves.sort((x, y) => x - y).map((i) => located[i].id), 0);
          }).addTo(layer);
      }
    };
    map.on('moveend', () => { view.current = { center: map.getCenter(), zoom: map.getZoom() }; draw(); });
    if (view.current) map.setView(view.current.center, view.current.zoom);
    else if (located.length) {
      // Start on the busiest area; a few trips abroad would otherwise zoom out to the whole world.
      const main = places[0]?.[0], pts = located.filter((a) => !main || a.country === main).map((a) => [a.lat!, a.lon!] as [number, number]);
      map.fitBounds(L.latLngBounds(pts).pad(0.1), { maxZoom: 11 });
    } else map.setView([25, 20], 2);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); map.remove(); };
  }, [located, online, places, theme]);

  return (
    <>
      <Header title="Places" note={`${count(located.length, 'item')} with a location`}>
        <label className="switch inline" title="Loads map images from openstreetmap.org for the area you look at"><span>Street map (online)</span>
          <input type="checkbox" checked={online} onChange={(e) => void patchSettings({ onlineMaps: e.target.checked })} /></label>
        <FilterMenu />
      </Header>
      <div className="map-view">
        <div className="scroller place-list">
          {places.map(([country, p]) => (
            <div key={country}>
              <button type="button" className="place-row country" aria-expanded={tab === country || places[0][0] === country && tab === null} onClick={() => setTab(tab === country ? '' : country)}><b>{country}</b><small>{num(p.n)}</small></button>
              {(tab === country || (tab === null && places[0][0] === country)) && <>
                <button type="button" className="place-row" onClick={() => go({ v: 'place', id: country, city: false })}><span>Everywhere in {country}</span></button>
                {[...p.cities].sort((a, b) => b[1] - a[1]).map(([city, n]) => <button key={city} type="button" className="place-row" onClick={() => go({ v: 'place', id: city, city: true })}><span>{city}</span><small>{num(n)}</small></button>)}
              </>}
            </div>
          ))}
        </div>
        <div ref={el} className="map" />
      </div>
    </>
  );
}
