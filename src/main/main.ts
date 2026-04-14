import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, nativeTheme, protocol, session, shell } from 'electron';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Asset, ExportRequest, LocalAlbum, Manifest, Progress, SearchQuery, Settings } from '../shared/types';
import { Core, type Viewer } from './core';
import { exportAssets, insideBackup } from './export';
import { findNearby } from './locate';
import { SettingsStore } from './store';

const ORIGIN = 'gallery://app';
const HERE = __dirname;
const RENDERER = path.join(HERE, '..', 'renderer');

app.setName('iPhone Gallery');
if (process.env.GALLERY_USER_DATA) app.setPath('userData', process.env.GALLERY_USER_DATA);
// WebContents that show local photos have no reason to talk to anything but the map tile server.
protocol.registerSchemesAsPrivileged([{ scheme: 'gallery', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let grabber: BrowserWindow | null = null;
let settings: SettingsStore;

const send = (p: Progress) => { if (win && !win.isDestroyed()) win.webContents.send('progress', p); };

// ---------------------------------------------------------------- video frames

/** Chromium decodes the iPhone's HEVC video in hardware, so a hidden window doubles as the frame grabber. */
let grabReady: Promise<void> | null = null;
const grabs = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
const grabQueue: number[] = [];
const waiting = new Map<number, Promise<Uint8Array>>();
let grabId = 0;

function openGrabber() {
  return (grabReady ??= (async () => {
    grabber = new BrowserWindow({ show: false, width: 640, height: 640, webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, backgroundThrottling: false } });
    grabber.webContents.setAudioMuted(true);
    grabber.on('closed', () => { grabber = null; grabReady = null; });
    await grabber.loadURL(`${ORIGIN}/grab.html`);
  })());
}
function pumpGrabs() {
  while (grabs.size < 3 && grabQueue.length) {
    const token = grabQueue.pop()!;
    const start = starters.get(token)!;
    starters.delete(token);
    start();
  }
}
const starters = new Map<number, () => void>();
function grabFrame(id: number): Promise<Uint8Array> {
  const existing = waiting.get(id);
  if (existing) return existing;
  const p = openGrabber().then(() => new Promise<Uint8Array>((resolve, reject) => {
    const token = ++grabId;
    starters.set(token, () => {
      const timer = setTimeout(() => { if (grabs.delete(token)) { reject(new Error('No frame in time')); pumpGrabs(); } }, 15000);
      grabs.set(token, { resolve, reject, timer });
      grabber?.webContents.send('grab', { token, id });
    });
    grabQueue.push(token);
    pumpGrabs();
  })).finally(() => waiting.delete(id));
  waiting.set(id, p);
  return p;
}
ipcMain.on('grabbed', (e, { token, data }: { token: number; data: Uint8Array | null }) => {
  if (e.sender !== grabber?.webContents) return;
  const g = grabs.get(token);
  if (!g) return;
  grabs.delete(token);
  clearTimeout(g.timer);
  if (data?.byteLength) g.resolve(data); else g.reject(new Error('Video could not be decoded'));
  pumpGrabs();
});

const core = new Core({
  code: HERE, renderer: RENDERER, grabFrame, onProgress: (p) => send(p),
  folders: (root) => {
    const key = createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 12), dir = path.join(app.getPath('userData'), 'libraries', key);
    return { cache: path.join(dir, 'cache'), changes: path.join(dir, 'shared', 'my-changes.json') };
  },
});
const { media } = core;
const viewer: Viewer = { hidden: false };

async function open(from: string | null, rescan = false): Promise<Manifest | null> {
  viewer.hidden = false;
  const m = await core.open(from, rescan);
  if (m) settings.patch({ library: m.root });
  return m;
}

// ---------------------------------------------------------------- ipc

let exporting = false;
let lastExport: string | null = null;

function handle<A extends any[], R>(name: string, fn: (...args: A) => R | Promise<R>) {
  ipcMain.handle(name, (e, ...args) => {
    if (!e.senderFrame?.url.startsWith(`${ORIGIN}/index.html`)) throw new Error('Not allowed');
    return fn(...(args as A));
  });
}

handle('state', () => core.state(settings.settings));
handle('open', async (from?: string | null, rescan?: boolean) => {
  // Tests pin the library, and must never fall through to a real backup nearby.
  if (process.env.GALLERY_LIBRARY) return open(process.env.GALLERY_LIBRARY, rescan);
  if (from) return open(from, rescan);
  const saved = settings.settings.library;
  return (saved && (await open(saved, rescan))) || open(findNearby(app.getAppPath()) ?? findNearby(path.dirname(app.getPath('exe'))), rescan);
});
handle('pick', async () => {
  const r = await dialog.showOpenDialog(win!, { title: 'Choose the backup folder', properties: ['openDirectory'], defaultPath: settings.settings.library ?? undefined });
  if (r.canceled) return null;
  const m = await open(r.filePaths[0]);
  if (!m) throw new Error('No iPhone photo library in that folder. Choose the folder that contains DCIM and PhotoData.');
  return m;
});
handle('settings', (p: Partial<Settings>) => {
  const { library: _ignored, ...safe } = p;
  const s = settings.patch(safe);
  nativeTheme.themeSource = s.theme;
  return s;
});
handle('search', (q: SearchQuery) => core.search(q));
handle('details', (id: number) => core.details(id, viewer));
handle('duplicates', () => core.duplicates());
handle('hidden:unlock', (code: string | null) => core.unlock(code, viewer));
handle('hidden:lock', () => { viewer.hidden = false; });
handle('passcode', (current: string | null, next: string | null) => core.setPasscode(current, next));
handle('favorite', (uuids: string[], on: boolean) => core.setFavorite(uuids, on));
handle('albums', (albums: LocalAlbum[]) => core.saveAlbums(albums));
handle('person', (uuid: string, name: string) => core.renamePerson(uuid, name));

handle('export', async (req: ExportRequest) => {
  if (exporting) throw new Error('An export is already running');
  const list = req.ids.map((id) => core.need(id, viewer)).filter((a) => !a.missing);
  if (!list.length) throw new Error('None of these files are in the backup');
  const r = await dialog.showOpenDialog(win!, { title: 'Export to', buttonLabel: 'Export here', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  if (insideBackup(r.filePaths[0], core.library!.manifest.root)) throw new Error('That folder is inside the backup. Choose one outside it so the backup stays unchanged.');
  exporting = true;
  lastExport = r.filePaths[0];
  const label = `Exporting ${list.length.toLocaleString()} ${list.length === 1 ? 'item' : 'items'}`;
  send({ job: 'export', label, done: 0, total: list.length });
  try {
    return await exportAssets(media, list, req.format, req.live, r.filePaths[0], (done) => send({ job: 'export', label, done, total: list.length }), () => !exporting);
  } finally { exporting = false; }
});
handle('cancel', (job: 'export' | 'prepare') => { if (job === 'export') exporting = false; else core.preparing = false; });

const fileOf = (id: number) => media.file(core.need(id, viewer));
handle('reveal', (id: number) => shell.showItemInFolder(fileOf(id)));
handle('openWith', async (id: number) => { const err = await shell.openPath(fileOf(id)); if (err) throw new Error(err); });
handle('openExport', async () => { if (lastExport) await shell.openPath(lastExport); });
handle('copy', async (id: number) => {
  const a = core.need(id, viewer);
  if (a.video) return false;
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Buffer.from(await media.png(a))], { type: 'image/png' }) })]);
  return true;
});
ipcMain.on('drag', async (e, ids: number[]) => {
  if (e.sender !== win?.webContents) return;
  const list = ids.map((id) => media.allowed(id, viewer)).filter((a): a is Asset => !!a && !a.missing);
  if (!list.length) return;
  const icon = nativeImage.createFromBuffer(Buffer.from(await media.thumb(list[0], 256).catch(() => new Uint8Array())));
  if (icon.isEmpty()) return;
  e.sender.startDrag({ file: media.file(list[0]), files: list.map((a) => media.file(a)), icon: icon.resize({ width: 96 }) });
});
handle('prepare', () => core.prepare());
handle('cache:size', () => core.cacheSize());
handle('cache:clear', () => core.clearCache());

handle('fullscreen', (on: boolean) => win?.setFullScreen(on));
handle('titlebar', (dark: boolean, immersive: boolean) => {
  win?.setTitleBarOverlay({ color: '#00000000', symbolColor: immersive || dark ? '#e8e6ea' : '#2a272d', height: 48 });
});

// ---------------------------------------------------------------- window

function createWindow() {
  const w = settings.window;
  win = new BrowserWindow({
    x: w.x, y: w.y, width: w.width, height: w.height, minWidth: 760, minHeight: 520, show: false, title: 'iPhone Gallery',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1c1e' : '#f6f5f7',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e8e6ea' : '#2a272d', height: 48 },
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.removeMenu();
  if (w.maximized) win.maximize();
  win.once('ready-to-show', () => { if (process.env.GALLERY_TEST) win?.showInactive(); else win?.show(); });
  win.on('close', () => { if (win) settings.saveWindow({ ...win.getNormalBounds(), maximized: win.isMaximized() }); });
  win.on('closed', () => { win = null; grabber?.destroy(); app.quit(); });
  win.webContents.on('before-input-event', (_e, i) => { if (!app.isPackaged && i.type === 'keyDown' && i.key === 'F12') win?.webContents.toggleDevTools(); });
  void win.loadURL(`${ORIGIN}/index.html`);
}

app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://www.openstreetmap.org/')) void shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e) => e.preventDefault());
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

void app.whenReady().then(() => {
  settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'));
  nativeTheme.themeSource = settings.settings.theme;
  protocol.handle('gallery', (req) => media.handle(req, viewer));
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  // The only network access, and only while street maps are switched on.
  ses.webRequest.onBeforeRequest((d, done) => {
    const u = new URL(d.url);
    const local = ['gallery:', 'devtools:', 'blob:', 'data:'].includes(u.protocol);
    done({ cancel: !local && !(settings.settings.onlineMaps && u.protocol === 'https:' && u.hostname === 'tile.openstreetmap.org') });
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { void core.stop(); });
