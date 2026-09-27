import '@fontsource-variable/hanken-grotesk';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { ContextMenu, Dialogs, SelectionBar, Toasts } from './components/Overlays';
import { Sidebar, Tabs } from './components/Sidebar';
import { useCollection } from './lib/collections';
import { num } from './lib/format';
import { api, goBack, pickLibrary, refresh, select, start, useStore, type Route } from './lib/store';
import { Albums, Duplicates, Hidden, Memories, People, SearchView } from './views/Collections';
import { CollectionView, Library } from './views/Library';
import { MapView } from './views/MapView';
import { SignIn } from './views/SignIn';
import { Slideshow } from './views/Slideshow';
import { Viewer } from './views/Viewer';

function View({ route }: { route: Route }) {
  switch (route.v) {
    case 'library': return <Library />;
    case 'memories': return <Memories />;
    case 'people': return <People />;
    case 'albums': return <Albums />;
    case 'hidden': return <Hidden />;
    case 'duplicates': return <Duplicates />;
    case 'search': return <SearchView />;
    case 'map': return <MapView />;
    default: return <CollectionView route={route} />;
  }
}

function SelectAll({ route }: { route: Route }) {
  const c = useCollection(route);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (!e.ctrlKey || e.key.toLowerCase() !== 'a' || s.viewer || s.dialog || (e.target as HTMLElement).matches('input[type=text], input[type=password]')) return;
      if (['memories', 'people', 'albums', 'map', 'duplicates', 'search'].includes(route.v) || (route.v === 'library' && (s.mode === 'years' || s.mode === 'months'))) return;
      e.preventDefault();
      select(c.assets.map((a) => a.id));
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [c, route]);
  return null;
}

function useTheme() {
  const theme = useStore((s) => s.settings.theme), immersive = useStore((s) => !!s.viewer || !!s.slideshow);
  const [system, setSystem] = useState(matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { const q = matchMedia('(prefers-color-scheme: dark)'), f = () => setSystem(q.matches); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, []);
  const dark = theme === 'dark' || (theme === 'system' && system);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; void api.titlebar(dark, immersive); }, [dark, immersive]);
}

function App() {
  useTheme();
  const { phase, error, route, viewer, slideshow, progress, blur } = useStore();
  useEffect(() => {
    document.documentElement.classList.toggle('web', api.web);
    void start();
    const seen = () => { if (document.visibilityState === 'visible') void refresh(); };
    addEventListener('focus', seen); document.addEventListener('visibilitychange', seen);
    const key = (e: KeyboardEvent) => {
      const s = useStore.getState(), typing = (e.target as HTMLElement).matches('input[type=text], input[type=password]');
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'b') { e.preventDefault(); useStore.setState({ blur: !s.blur }); }
      if (s.viewer || s.slideshow || s.dialog || typing) return;
      if (e.key === 'Escape' && s.selected.size) select([]);
      else if (e.altKey && e.key === 'ArrowLeft') goBack();
      else if (e.key === '?') useStore.setState({ dialog: { d: 'shortcuts' } });
      else if (e.ctrlKey && e.key.toLowerCase() === 'e' && s.selected.size) { e.preventDefault(); useStore.setState({ dialog: { d: 'export', ids: [...s.selected] } }); }
    };
    const mouse = (e: MouseEvent) => { if (e.button === 3 && !useStore.getState().viewer) goBack(); };
    addEventListener('keydown', key); addEventListener('mouseup', mouse);
    return () => { removeEventListener('keydown', key); removeEventListener('mouseup', mouse); };
  }, []);
  if (phase === 'login' || phase === 'setup') return <SignIn mode={phase} />;
  if (phase !== 'ready') {
    const p = progress.load;
    return (
      <div className="splash"><div className="drag" />
        {phase === 'loading' ? <div role="status"><p>{p?.label ?? 'Opening library'}</p>{!!p?.total && <progress value={p.done} max={p.total} aria-label={p.label} />}{!!p?.total && p.done > 0 && <small>{num(p.done)} of {num(p.total)}</small>}</div>
          : api.web ? <div><h1>The gallery isn’t ready</h1><p className="bad" role="alert">{error}</p><button type="button" className="btn primary" onClick={() => location.reload()}>Try again</button></div>
          : <div><h1>Open your iPhone backup</h1><p>Choose the folder that contains DCIM and PhotoData. The app only reads it and never changes your files.</p>{error && <p className="bad" role="alert">{error}</p>}<button type="button" className="btn primary" autoFocus onClick={() => void pickLibrary()}>Choose folder</button></div>}
      </div>
    );
  }
  return (
    <div className={blur ? 'app blur' : 'app'}>
      <div className="shell" inert={!!viewer || !!slideshow}><Sidebar /><main><View route={route} /><SelectAll route={route} /><SelectionBar /></main><Tabs /></div>
      {viewer && <Viewer />}
      {slideshow && <Slideshow />}
      <Dialogs /><ContextMenu /><Toasts />
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="splash"><div><h1>This view stopped working</h1><p>{this.state.error.message}</p><button type="button" className="btn primary" onClick={() => location.reload()}>Reload the app</button></div></div>;
  }
}
createRoot(document.getElementById('root')!).render(<Boundary><App /></Boundary>);
