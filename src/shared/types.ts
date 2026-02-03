/** One photo or video. Times are milliseconds; `t` is the capture-local wall clock stored as if it were UTC. */
export interface Asset {
  id: number;
  uuid: string;
  name: string;
  /** Path relative to the Media folder, always with forward slashes. */
  path: string;
  t: number;
  added: number;
  w: number;
  h: number;
  /** Seconds, 0 for photos. */
  dur: number;
  video: boolean;
  fav: boolean;
  hidden: boolean;
  trashed: boolean;
  /** An edited version exists on disk. */
  edited: boolean;
  live: boolean;
  types: MediaType[];
  lat: number | null;
  lon: number | null;
  city: string | null;
  country: string | null;
  app: string | null;
  size: number;
  /** Record number in Apple's thumbnail table, or -1. */
  tiny: number;
  /** Apple's own quality score, used to pick covers. */
  score: number;
  missing: boolean;
}

export type MediaType =
  | 'video' | 'selfie' | 'live' | 'portrait' | 'panorama' | 'timelapse' | 'slomo'
  | 'cinematic' | 'screenshot' | 'recording' | 'animated' | 'raw';

export interface Album { id: number; title: string; assets: number[]; }
export interface Person { id: number; uuid: string; name: string | null; pet: boolean; confirmed: boolean; assets: number[]; }
export interface Memory { id: number; title: string; subtitle: string; assets: number[]; key: number | null; }

export interface Manifest {
  root: string;
  assets: Asset[];
  albums: Album[];
  people: Person[];
  memories: Memory[];
  /** Day (YYYY-MM-DD) to place name, from Apple's own grouping. */
  dayPlaces: Record<string, string>;
  hiddenCount: number;
  hasSearchIndex: boolean;
}

export interface LocalAlbum { id: string; title: string; assets: string[]; }
export interface Overlay {
  favorites: Record<string, boolean>;
  albums: LocalAlbum[];
  people: Record<string, string>;
}

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  onlineMaps: boolean;
  newestFirst: boolean;
  tile: number;
  squareTiles: boolean;
  library: string | null;
}

export interface SearchHit { gid: number; label: string; kind: string; count: number; }
export interface SearchResult { ids: number[]; suggestions: SearchHit[]; }
export interface SearchQuery { text: string; chips: number[]; }

export interface Details {
  file: string;
  editedFile: string | null;
  size: number;
  caption: string | null;
  address: string | null;
  camera: string | null;
  lens: string | null;
  aperture: number | null;
  shutter: number | null;
  iso: number | null;
  focal: number | null;
  focal35: number | null;
  flash: boolean | null;
  fps: number | null;
  codec: string | null;
  bitrate: number | null;
  people: number[];
  albums: number[];
  keywords: string[];
  scenes: string[];
  text: string[];
}

export type ExportFormat = 'current' | 'original' | 'jpeg';
export interface ExportRequest { ids: number[]; format: ExportFormat; live: boolean; }
export interface ExportResult { done: number; failed: string[]; folder: string | null; cancelled: boolean; }

export interface AppState {
  settings: Settings;
  overlay: Overlay;
  hasPasscode: boolean;
}

export interface Progress { job: 'load' | 'export' | 'prepare'; label: string; done: number; total: number; }

export interface GalleryApi {
  /** True in a browser, where files, folders and windows of the PC are out of reach. */
  web: boolean;
  /** Browser only: asks for an H.264 copy of a video this device can't play. */
  convert(id: number, original: boolean): Promise<'ready' | 'working' | 'failed'>;
  state(): Promise<AppState>;
  open(path?: string | null, rescan?: boolean): Promise<Manifest | null>;
  pick(): Promise<Manifest | null>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  search(q: SearchQuery): Promise<SearchResult>;
  details(id: number): Promise<Details>;
  duplicates(): Promise<number[][]>;
  unlockHidden(passcode: string | null): Promise<Asset[] | null>;
  lockHidden(): Promise<void>;
  setPasscode(current: string | null, next: string | null): Promise<boolean>;
  setFavorite(uuids: string[], on: boolean): Promise<Overlay>;
  saveAlbums(albums: LocalAlbum[]): Promise<Overlay>;
  renamePerson(uuid: string, name: string): Promise<Overlay>;
  exportFiles(req: ExportRequest): Promise<ExportResult | null>;
  cancel(job: 'export' | 'prepare'): Promise<void>;
  reveal(id: number): Promise<void>;
  openWith(id: number): Promise<void>;
  openExport(): Promise<void>;
  copy(id: number): Promise<boolean>;
  drag(ids: number[]): void;
  prepare(): Promise<number>;
  cacheSize(): Promise<number>;
  clearCache(): Promise<void>;
  fullscreen(on: boolean): Promise<void>;
  titlebar(dark: boolean, immersive: boolean): Promise<void>;
  onProgress(fn: (p: Progress) => void): () => void;
}
