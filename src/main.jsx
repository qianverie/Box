import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import './components/modules.css';
import '../electron/scrollbars.css';
import './components/controls.css';
import './components/sliders.css';
import './components/reader-panel.css';
import './components/motion.css';
import './modules/music/music-desk.css';
import './modules/music/collections.css';
import './modules/music/music-activity.css';
import './modules/music/listening-stats.css';
import './modules/music/heart-sync.css';
import { command } from './core/useWorkspace';

async function start() {
  const popup = new URLSearchParams(location.search).get('popup');
  const boot = popup ? await command('receive', null, popup) : null;
  if (popup && !boot) return;
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App boot={boot} />
    </React.StrictMode>
  );
}

start();
