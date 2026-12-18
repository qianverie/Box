import ProgressDialog from './components/ProgressDialog.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { useVideo } from './modules/video/useVideo';
import { useAudioQueue } from './core/useAudioQueue';
import { prepareEntry, warmVisible } from './core/modulePreload.mjs';
import { primeDiscovery, startDiscovery } from './core/useDiscovery';
import TitleBar from './components/TitleBar.jsx';
import Interlude from './components/Interlude.jsx';
import WelcomeView from './components/WelcomeView.jsx';
import DownloadsView from './components/DownloadsView.jsx';
import { ModuleContext, configure, useModules } from './modules';
import { Handoff, command, useWorkspace, useWindowEvent } from './core/useWorkspace';
import { usePlaybackBridge } from './core/usePlaybackBridge';
import WindowBar, { MusicRemote } from './components/WindowBar.jsx';
import ModuleHost from './core/ModuleHost.jsx';
import ViewFrame from './core/ViewFrame.jsx';
import { useNavigationKeys } from './core/useNavigationKeys';
import { createWorkspaceData } from './core/workspaceData.mjs';
import GlobalAudioBar from './components/GlobalAudioBar.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import { SearchField, QuickSearch, focusSearch, SearchFeedback } from './components/SearchField.jsx';
import './components/actions.css';

export default function App({ boot }) {
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  useWindowEvent(event => { if (event.type === 'config') setConfig(event.config); });
  const read = () => window.animeBox.modules.get().then(setConfig).catch(e => setError(e.message));
  useEffect(() => { read(); }, []);
  const registry = React.useMemo(() => config && ({
    ...configure(config), warning:config.warning,
    change: async command => setConfig(await window.animeBox.modules.update(command)),
    install: async () => {
      const result = await window.animeBox.modules.install();
      if (result) setConfig(result);
      return !!result;
    },
  }), [config]);
  if (!registry) return error ? <div className="p-8">模块配置读取失败　<button onClick={read}>重试</button></div> : null;
  return <ModuleContext.Provider value={registry}><Workspace boot={boot} /></ModuleContext.Provider>;
}

function PopupFrame({ children }) {
  return children;
}

function Workspace({ boot }) {
  const popup = boot?.domain;
  const Frame = popup ? PopupFrame : Interlude;
  const [overview, setOverview] = useState(false);
  const [mini, setMini] = useState(false);
  const [audioDock, setAudioDock] = useState(null);
  const Bar = popup ? WindowBar : TitleBar;
  const registry = useModules();
  const videoEnabled = !!registry.get('video');
  const musicEnabled = !!registry.get('music');
  const {
    domain, pages, subPage, detail, views, revision, parkedFlow, hasReader,
    open: handleDomainChange, openDefault, setSubPage,
    search, runSearchForDomain, resetSearch, setSearchQuery, setSearchScope, clearSearch,
    detached, detach, busy, recall, notice, notify, handoff,
  } = useWorkspace(boot);
  const home = !popup && domain === 'welcome' && !overview;
  useEffect(() => {
    if (!detail && subPage === 'discover') startDiscovery(domain);
  }, [domain, subPage, detail]);
  const goHome = () => {
    setOverview(false);
    handleDomainChange('welcome');
  };
  useEffect(() => { if (domain !== 'welcome') setOverview(false); }, [domain]);
  const onFlow = domain === 'music' && subPage === 'flow';
  const musicFlow = onFlow && !mini;
  const flowViews = onFlow ? views : musicEnabled && !detached.includes('music') && parkedFlow;
  const compactable = domain === 'music' || (!!detail?.item && ['comic','novel','video'].includes(domain));
  const toggleMini = () => {
    command('compact', !mini);
    setMini(!mini);
  };
  useEffect(() => {
    if (!compactable && mini) toggleMini();
  }, [compactable, mini]);
  useEffect(() => {
    if (popup) document.title = registry.get(popup)?.name + ' · Interlude';
  }, [popup, registry]);
  const [usageStats, setUsageStats] = useState(null);
  const sessionClock = useRef({ total:0, started:document.hidden ? null : performance.now() });
  const initialBootHandledRef = useRef(false);

  const [sources, writeSources] = useState([]);
  const [favorites, writeFavorites] = useState([]);
  const [history, writeHistory] = useState([]);
  const [settings, writeSettings] = useState({
    adBlockEnabled: true,
    filterM3u8Ads: true,
    useStreamProxy: true,
    defaultSpeed: 1.0,
    autoPlayNext: true,
    skipIntroSec: 0,
    skipOutroSec: 0,
    customBlockDomains: [],
    enableMovieSources: true,
    autoSelectBestSource: true,
    minimizeToTray: true,
    bossKeyEnabled: true,
    showWelcomeOnStartup: true,
  });
  const theme = settings.theme === 'light' ? 'light' : 'dark';
  React.useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  const [adblockStats, writeStats] = useState({ blockedCount: 0, recentBlocked: [] });
  const [quickOpen, setQuickOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const localAudio = useAudioQueue(domain === 'music' && subPage !== 'flow' && !!detail?.stage && !popup,
    musicEnabled, !popup, domain === 'music' || detached.includes('music'));
  const player = usePlaybackBridge(popup, detached.includes('music'), localAudio);
  const {
    audioQueue, audioIndex, resolvedTrack, audioCurrentTime, audioPauseSignal,
    playMusicTrack, pauseGlobalAudio, stepAudioQueue, onProgressTick,
  } = player;

  const [downloads, writeDownloads] = useState([]);
  const [issues, setIssues] = useState([]);
  const defaultRef = useRef(openDefault);
  React.useLayoutEffect(() => { defaultRef.current = openDefault; });
  const [data] = useState(() => createWorkspaceData(window.animeBox, {
    sources:writeSources, favorites:writeFavorites, history:writeHistory, downloads:writeDownloads,
    ...(popup ? {} : {stats:writeStats}),
    settings:cfg => {
      writeSettings(cfg);
      if (initialBootHandledRef.current) return;
      initialBootHandledRef.current = true;
      if (!popup && cfg.showWelcomeOnStartup === false) defaultRef.current();
    },
  }, setIssues));
  const setSources = next => data.update('sources',next);
  const setFavorites = next => data.update('favorites',next);
  const setHistory = next => data.update('history',next);
  const setSettings = next => data.update('settings',next);
  const setDownloads = next => data.update('downloads',next);
  const setAdblockStats = next => { if (!popup) data.update('stats',next); };
  const reloadAllState = () => data.reload();

  useWindowEvent(({type, section, stats}) => {
    if (type === 'stats') setAdblockStats(stats);
    if (type === 'local-music-changed') data.reload(['favorites']);
    if (type !== 'refresh') return;
    if (section === 'history' || section === 'favorites') data.reload([section]);
    else if (section === 'catalogues') data.reload(['sources']);
    else if (section === 'progress') data.reload(['history','favorites']);
    else reloadAllState();
  });

  const navigateRef = useRef(handleDomainChange);
  React.useLayoutEffect(() => { navigateRef.current = handleDomainChange; }, [handleDomainChange]);
  const domainRef = useRef(domain);
  const hasActiveAudioRef = useRef(false);
  useEffect(() => {
    domainRef.current = domain;
  }, [domain]);
  useEffect(() => {
    hasActiveAudioRef.current = Boolean(musicEnabled && player.playing && resolvedTrack?.playUrl);
  }, [musicEnabled, player.playing, resolvedTrack?.playUrl]);

  useEffect(() => {
    const api = window.animeBox;
    if (!api) return;

    reloadAllState();
    if (!popup) api.usage?.sessionStart?.().then((st) => st && setUsageStats(st)).catch(() => {});

    const onVisibility = () => {
      const clock = sessionClock.current;
      const now = performance.now();
      if (clock.started !== null) clock.total += now - clock.started;
      clock.started = document.hidden ? null : now;
    };
    if (!popup) document.addEventListener('visibilitychange', onVisibility);

    const usageTickTimer = !popup && setInterval(() => {
      if (document.hidden) return;
      api.usage
        ?.tick?.({
          domain: domainRef.current,
          deltaSec: 15,
          musicPlaying: hasActiveAudioRef.current,
        })
        .then((st) => st && setUsageStats(st))
        .catch(() => {});
    }, 15000);

    const unsubDl = api.downloads.onUpdated((tasks) => {
      setDownloads(tasks || []);
    });

    const unsubNav = api.appEvents?.onNavigate((nextPage) => {
      navigateRef.current('video', nextPage || 'discover');
    });

    const unsubHidden = api.appEvents?.onHiddenToTray(() => {
      document.querySelectorAll('video').forEach((v) => {
        try { v.pause(); } catch {}
      });
    });

    const unsubBoss = api.appEvents?.onBossHide(() => {
      document.querySelectorAll('video, audio').forEach((m) => {
        try { m.pause(); } catch {}
      });
    });

    const unsubCfg = api.settings?.onUpdated((cfg) => {
      if (cfg) setSettings(cfg);
    });

    return () => {
      data.cancel();
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(usageTickTimer);
      unsubDl?.();
      unsubNav?.();
      unsubHidden?.();
      unsubBoss?.();
      unsubCfg?.();
    };
  }, []);

  const [migration, setMigration] = useState(null);
  const openItem = (id, item, context = null) => {
    if (id === 'video') pauseGlobalAudio();
    if (id === 'comic' || id === 'novel') {
      const key = item.key || [id, item.sourceId, item.detailUrl].join('::');
      context = history.find(h => h.key === key) || context;
    }
    handleDomainChange(id, null, { item, context });
  };
  const openStage = () => handleDomainChange('music', 'flow', { stage: true });

  const handleResumeHistory = item => openItem(item.mediaType || 'video', item, item);

  const handleToggleFavorite = async (item, forceUpsert = false, musicUser) => {
    const exists = favorites.some((f) => f.key === item.key);
    try {
      const api = window.animeBox.favorites;
      const next = exists && !forceUpsert ? await api.remove(item.key,musicUser) : await api.upsert(item,musicUser);
      setFavorites(next);
      return true;
    } catch {
      notify('收藏更改未保存，请重试');
      return false;
    }
  };

  const handleSaveHistory = async (item) => {
    try {
      const next = await window.animeBox.history.upsert(item);
      if (!Array.isArray(next)) throw Error();
      setHistory(next);
      return true;
    } catch {
      notify('进度未保存，请检查磁盘空间和写入权限');
      return false;
    }
  };

  const handleUpdateSettings = async (patch) => {
    let next;
    try { next = await window.animeBox.settings.update(patch); }
    catch {
      notify('设置未保存，请检查磁盘空间和写入权限');
      return false;
    }
    setSettings(next);
    if ('enableMovieSources' in patch) {
      await data.reload(['sources','favorites','history']);
    }
    return true;
  };

  const video = useVideo({
    enabled: videoEnabled && (!popup || popup === 'video'), backgroundChecks: !popup,
    page:overview ? 'discover' : subPage,
    needsHome: overview || (domain === 'video' && !detail && ['discover','schedule'].includes(subPage)),
    settings, history, setFavorites, handleToggleFavorite, openItem, handleResumeHistory,
  });
  const { calendar, feeds } = video;
  useEffect(() => {
    if (popup) return;
    return warmVisible(registry, detached, id => id === 'video' ? video.prime() : primeDiscovery(id));
  }, [registry, detached, popup]);

  function prepareModule(id, selected) {
    const mod = registry.get(id);
    if (!mod || mod.hidden || mod.kind === 'web' || detached.includes(id) || id === domain) return;
    if (hasReader(id) || (id === 'music' && parkedFlow)) return;
    const page = mod.accepts(pages[id]) ? pages[id] : mod.landing;
    prepareEntry(mod, selected ? {page} : null);
    if (!selected) return;
    if (id === 'video') video.prepare({page});
    else if (page === 'discover') startDiscovery(id);
  }

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'resolving'
  ).length;
  const newUpdatesCount = favorites.filter(
    (f) => (!f.mediaType || f.mediaType === 'video') && f.hasNewEpisode
  ).length;

  const isDetailView = Boolean(detail) && !musicFlow;
  useNavigationKeys({domain, subPage, detail, overview, mini, player,
    leave:() => handleDomainChange(domain), closeOverview:goHome});
  const searchPage = !detail && subPage === 'search' && registry.get(domain)?.search;
  const onTab = page => {
    if (page === 'search' && searchPage && focusSearch()) return;
    setSubPage(page);
  };
  useEffect(() => {
    if (mini || !registry.searchable.length) return;
    const shortcut = e => {
      if (e.defaultPrevented || e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey ||
          e.key.toLowerCase() !== 'k' || document.querySelector('.anim-modal,dialog[open],[role="dialog"]')) return;
      e.preventDefault();
      if (!focusSearch()) setQuickOpen(true);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [mini, registry]);
  useEffect(() => { setQuickOpen(false); }, [domain, subPage, mini]);

  const renderDownloadsCenter = () => (
    <DownloadsView
      downloads={downloads}
      downloadDir={settings.downloadDir}
      onCancel={async (id) => setDownloads(await window.animeBox.downloads.cancel(id))}
      onRemove={async (id, del) => setDownloads(await window.animeBox.downloads.remove(id, del))}
      onShowInFolder={(p) => window.animeBox.downloads.showInFolder(p)}
    />
  );

  function renderModule(id, page, current, active = true) {
    return <Handoff.Provider value={active ? handoff : null}>
      <ModuleHost
        module={registry.get(id)}
        onHome={goHome}
        services={{
          navigation: {
            active, subPage:page, setSubPage, detail:current, runSearchForDomain, renderDownloadsCenter,
            openDetail: (item, context) => openItem(id, item, context),
            closeDetail: () => handleDomainChange(id),
          },
          library: {
            settings, favorites, history, setFavorites, setHistory, onMigrate: setMigration,
            handleToggleFavorite, handleSaveHistory, handleUpdateSettings,
          },
          video: { ...video, sources, setSources },
          player: {
            audioQueue, audioIndex, resolvedTrack, audioCurrentTime,
            transport:player.transport, playMusicTrack, playing:player.playing, enqueueNext:player.enqueueNext, pauseGlobalAudio, openStage,
          },
          search: {
            submittedQuery: search.query, searchDraft:search.draft,
            searchScope: search.scope, searchLoading: search.loading,
            searchResults: search.results, setSearchScope, clearSearch,
          },
        }}
      />
    </Handoff.Provider>;
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07080c] text-zinc-100 overflow-hidden select-none">
      <Frame home={home} domain={domain} detached={detached} onPrepare={prepareModule}
        onOpen={id => {
          if (id === 'welcome') goHome();
          else if (id !== domain || (id !== 'novel' && id !== 'comic')) handleDomainChange(id);
        }}>
      <Bar
        audioDockRef={setAudioDock}
        {...{detached,detach,busy,recall,mini,toggleMini,compactable}}
        theme={theme}
        onThemeChange={() => handleUpdateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}
        domain={domain}
        onDomainChange={handleDomainChange}
        home={home}
        onOverview={() => setOverview(true)}
        onGoHome={goHome}
        subPage={subPage}
        isDetailView={isDetailView}
        onSubPageChange={onTab}
        onQuickSearch={() => setQuickOpen(true)}
        newUpdatesCount={newUpdatesCount}
        activeDownloadsCount={activeDownloadsCount}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {notice && <div role="status" className={'text-xs py-2 text-center text-amber-300 ' + (home ? 'absolute bottom-4 inset-x-4 z-50 bg-zinc-900' : '')}>{notice}</div>}
      {!!issues.length && !mini && !notice && <div role="status" className={'py-2 text-center text-sm ' + (home ? 'absolute bottom-4 inset-x-4 z-50 bg-zinc-900 text-white' : '')}>
        {issues.join('、')}读取失败 <button className="ml-3 underline cursor-pointer" onClick={data.retry}>重试</button>
      </div>}
      {(!home || flowViews) && <main data-section={domain} data-view={detail ? "detail" : subPage} data-compact={mini ? domain : undefined} hidden={home || (mini && domain === 'music')} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        {!home && !onFlow && <ViewFrame views={views} page={subPage} detail={!!detail}
          scope={searchPage ? JSON.stringify([search.query,search.scope]) : ''}
          key={JSON.stringify([domain, subPage, detail?.item?.detailUrl, detail?.stage, revision])}
          className="anim-page"
        >
          {searchPage && <SearchField target={registry.get(domain)}
            value={search.draft} onChange={setSearchQuery} onClear={resetSearch} filled={!!search.query}
            onSubmit={q => runSearchForDomain(domain, q)}/>}
          {searchPage && <SearchFeedback key={JSON.stringify([domain,search.query,search.scope])} search={search}
            aggregate={domain !== 'music'}
            onRetry={() => runSearchForDomain(domain,search.query,search.scope)}/>}
          {domain === 'welcome' ? (
            <WelcomeView
              personalMode={false}
              history={history.filter(row => registry.get(row.mediaType || 'video'))}
              calendar={calendar}
              feeds={videoEnabled ? feeds : null}
              usageStats={usageStats}
              sessionClock={sessionClock.current}
              activeTrack={audioQueue[audioIndex] || null}
              resolvedTrack={resolvedTrack}
              onNavigateDomain={(dom, sub) => handleDomainChange(dom, sub)}
              onQuickSearch={(dom, q) => runSearchForDomain(dom, q)}
              onResumeHistory={handleResumeHistory}
              onOpenDirectItem={(item) => openItem('video', item, null)}
              onPlayTrack={playMusicTrack}
              onResumeTrack={player.resumeTrack}
              playing={player.playing}
              onOpenMusicStage={openStage}
              onUsageMetaChange={(next) => setUsageStats(next)}
            />
          ) : renderModule(domain, subPage, detail)}
        </ViewFrame>}
        {/* Keep just the dial's DOM across module switches. Hidden pages own
            neither the shared scroll position nor the active window handoff. */}
        {flowViews && <ViewFrame key="music-flow" views={flowViews} page="flow" scope=""
          hidden={!onFlow} inert={onFlow ? undefined : ''}
          style={{height:'100%', overflow:'hidden'}}>
          {renderModule('music', 'flow', onFlow ? detail : null, onFlow)}
        </ViewFrame>}
      </main>}
      {/* The full transport shares the content column, never the rail's height. */}
      {!popup && musicEnabled && <GlobalAudioBar
        transport={player.transport}
        hideControls={musicFlow || home}
        audioDock={audioDock}
        onResume={player.resumeTrack}
        onPlaybackFailure={player.failPlayback}
        onPlayingChange={player.setPlaying}
        queue={audioQueue}
        currentIndex={audioIndex}
        resolvedTrack={resolvedTrack}
        isMusicDomain={domain === 'music'}
        onSelectIndex={(i) => audioQueue[i] && playMusicTrack(audioQueue[i], audioQueue, i)}
        onPrev={(loop) => stepAudioQueue(-1, loop)}
        onNext={(loop) => stepAudioQueue(1, loop)}
        onOpenFullMusic={openStage}
        externalPauseSignal={audioPauseSignal}
        onProgressTick={onProgressTick}
      />}
      </Frame>

      {popup === 'music' && !musicFlow && <MusicRemote player={player} mini={mini} expand={toggleMini}/>}

      {quickOpen && <QuickSearch domain={domain} search={search}
        close={() => setQuickOpen(false)} submit={runSearchForDomain}/>}
      <SettingsModal
        onLaunch={(id, page) => { handleDomainChange(id,page); setSettingsOpen(false); }}
        open={settingsOpen}
        warning={notice}
        settings={settings}
        stats={adblockStats}
        onClearStats={async () => setAdblockStats(await window.animeBox.settings.adblockClear())}
        onUpdate={handleUpdateSettings}
        onBackupImported={reloadAllState}
        onOpenSourceManager={(targetDomain) => {
          handleDomainChange(targetDomain, 'sources');
          setSettingsOpen(false);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      {migration && <ProgressDialog item={migration} onClose={() => setMigration(null)}
        onChange={next => {
          setFavorites(next.favorites);
          setHistory(next.history);
        }}
      />}

    </div>
  );
}
