import { memo, useState } from 'react';
import type { Asset } from '../../shared/types';

/** Two layers: Apple's small thumbnail at once, then a sharper one when `sharp` allows and the size calls for it. */
export const Thumb = memo(function Thumb({ a, px, sharp = true }: { a: Asset; px: number; sharp?: boolean }) {
  const need = px * devicePixelRatio;
  const size = need <= 128 ? 0 : need <= 270 ? 256 : 720;
  const [ready, setReady] = useState(false);
  const [wanted, setWanted] = useState(sharp);
  if (sharp && !wanted) setWanted(true);
  if (a.missing) return <span className="thumb missing">Not in backup</span>;
  return (
    <span className="thumb">
      <img src={`/_m/tiny/${a.id}`} alt="" draggable={false} decoding="async" />
      {size > 0 && wanted && (
        <img className={ready ? 'hq ready' : 'hq'} src={`/_m/thumb/${a.id}?s=${size}`} alt="" draggable={false} decoding="async"
          onLoad={() => setReady(true)} onError={(e) => { e.currentTarget.hidden = true; }} />
      )}
    </span>
  );
});
