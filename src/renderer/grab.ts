/** Hidden page that turns a video into one still frame for the thumbnail pipeline. */
declare const grabber: { onGrab(fn: (j: { token: number; id: number }) => void): void; done(token: number, data: Uint8Array | null): void };

async function frame(id: number): Promise<Uint8Array | null> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  const event = (ok: string) => new Promise<void>((res, rej) => {
    v.addEventListener(ok, () => res(), { once: true });
    v.addEventListener('error', () => rej(new Error('decode')), { once: true });
  });
  try {
    const ready = event('loadeddata');
    v.src = `/_m/video/${id}`;
    await ready;
    // A little way in: the very first frame is often black or blurred.
    const at = Math.min(0.6, (v.duration || 0) / 3);
    if (at > 0.05) { const seeked = event('seeked'); v.currentTime = at; await seeked; }
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
    const c = new OffscreenCanvas(Math.max(1, Math.round(v.videoWidth * scale)), Math.max(1, Math.round(v.videoHeight * scale)));
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
  } finally { v.removeAttribute('src'); v.load(); }
}
grabber.onGrab(({ token, id }) => { frame(id).then((d) => grabber.done(token, d), () => grabber.done(token, null)); });
