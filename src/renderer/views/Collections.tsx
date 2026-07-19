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

