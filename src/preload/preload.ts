import { contextBridge, ipcRenderer } from 'electron';
import type { GalleryApi } from '../shared/types';

const call = (name: string) => (...args: any[]) => ipcRenderer.invoke(name, ...args);

if (location.pathname === '/grab.html') {
  contextBridge.exposeInMainWorld('grabber', {
    onGrab: (fn: (job: { token: number; id: number }) => void) => ipcRenderer.on('grab', (_e, job) => fn(job)),
    done: (token: number, data: Uint8Array | null) => ipcRenderer.send('grabbed', { token, data }),
  });
} else {
  const api: GalleryApi = {
    web: false, convert: async () => 'failed',
    state: call('state'), open: call('open'), pick: call('pick'), setSettings: call('settings'),
    search: call('search'), details: call('details'), duplicates: call('duplicates'),
    unlockHidden: call('hidden:unlock'), lockHidden: call('hidden:lock'), setPasscode: call('passcode'),
    setFavorite: call('favorite'), saveAlbums: call('albums'), renamePerson: call('person'),
    exportFiles: call('export'), cancel: call('cancel'), reveal: call('reveal'), openWith: call('openWith'), openExport: call('openExport'), copy: call('copy'),
    drag: (ids) => ipcRenderer.send('drag', ids),
    prepare: call('prepare'), cacheSize: call('cache:size'), clearCache: call('cache:clear'),
    fullscreen: call('fullscreen'), titlebar: call('titlebar'),
    onProgress: (fn) => {
      const l = (_e: unknown, p: any) => fn(p);
      ipcRenderer.on('progress', l);
      return () => ipcRenderer.off('progress', l);
    },
  };
  contextBridge.exposeInMainWorld('gallery', api);
}
