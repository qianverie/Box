import { createContext, useContext } from 'react';
import { Film, BookOpen, FileText, Music2, LayoutGrid, Globe } from 'lucide-react';
import { entryLoader } from '../core/modulePreload.mjs';
import { configuredRegistry } from '../core/modulePolicy.mjs';

const icons = { Film, BookOpen, FileText, Music2, LayoutGrid };
const manifests = import.meta.glob('./*/module.json', { eager: true, import: 'default' });
const entries = import.meta.glob('./*/Entry.jsx');
const bundled = Object.values(manifests).map(m => ({
  ...m, icon: icons[m.icon] || LayoutGrid, load: entryLoader(entries['./' + m.id + '/Entry.jsx']),
}));
const loadWeb = () => import('../components/LocalWebView.jsx');

export const ModuleContext = createContext(null);
export const useModules = () => useContext(ModuleContext);
export const configure = ({local, prefs}) => configuredRegistry(bundled, local, prefs, loadWeb, Globe);
