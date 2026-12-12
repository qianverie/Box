import React, { useEffect, useMemo, useState } from 'react';
import {
  Disc3,
  Download,
  Heart,
  Loader2,
  Music2,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { parseLrc } from './GlobalAudioBar.jsx';
import CrossMediaBar from './CrossMediaBar.jsx';

export default function MusicView({
  subPage, // 'discover' | 'search' | 'library' | 'sources' | 'stage'
  searchQuery,
  searchLoading,
  searchResults,
  favorites,
  activeTrack,
  resolvedTrack,
  audioCurrentTime,
  onPlayTrack,
  onToggleFavorite,
  onOpenStage,
  onBackFromStage,
  onJumpCrossMedia,
}) {
  const [discover, setDiscover] = useState({ sections: [] });
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [sources, setSources] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('ALL');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [dlStatus, setDlStatus] = useState('');

  useEffect(() => {
    window.animeBox?.music.sourcesList().then((s) => setSources(s || []));
    window.animeBox?.music.playlistsList().then((p) => setPlaylists(p || []));
  }, []);

  useEffect(() => {
    if (subPage !== 'discover') return;
    setLoadingDiscover(true);
    window.animeBox?.music
      .discover()
      .then((res) => res && setDiscover(res))
      .finally(() => setLoadingDiscover(false));
  }, [subPage]);

  const likedSongs = favorites.filter((f) => f.mediaType === 'music');

  const lyrics = useMemo(() => parseLrc(resolvedTrack?.lyric || ''), [resolvedTrack?.lyric]);
  const activeLyricIdx = useMemo(() => {
    if (!lyrics.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.length; i += 1) {
      if (audioCurrentTime >= lyrics[i].time - 0.15) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, audioCurrentTime]);

  const handleDownloadTrack = async (track) => {
    setDlStatus(`正在解析 ${track.title} 音频流...`);
    try {
      const res =
        activeTrack?.id === track.id && resolvedTrack?.ok
          ? resolvedTrack
          : await window.animeBox.music.resolveTrack(track);
      if (!res?.ok) {
        setDlStatus(res?.reason || '暂无可下载音源');
      } else {
        await window.animeBox.downloads.musicTrack({ track, resolved: res });
        setDlStatus(`已加入离线下载：${track.title}`);
      }
    } catch (err) {
      setDlStatus(err.message);
    }
    setTimeout(() => setDlStatus(''), 3000);
  };

  if (subPage === 'stage' && activeTrack) {
    const coverSrc = resolvedTrack?.cover || activeTrack.cover || '';
    return (
      <div className="relative min-h-[calc(100vh-152px)] overflow-hidden flex items-center justify-center px-6 py-10">
        {coverSrc && (
          <img
            src={coverSrc}
            alt=""
            className="absolute inset-0 w-full h-full object-cover scale-110 opacity-30 blur-3xl pointer-events-none"
          />
        )}
        <div className="absolute inset-0 bg-[#07080c]/75" />

        <div className="relative z-10 w-full max-w-5xl space-y-8">
          <div className="flex items-center justify-between">
            <button
              onClick={onBackFromStage}
              className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/12 text-xs text-white cursor-pointer"
            >
              返回列表
            </button>
            <div className="flex items-center gap-2">
              {resolvedTrack?.br > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-xs font-mono">
                  {resolvedTrack.br >= 700 ? `FLAC ${resolvedTrack.br}kbps` : `${resolvedTrack.br}kbps`}
                </span>
              )}
              <button
                onClick={() => handleDownloadTrack(activeTrack)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/12 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {dlStatus || '下载无损'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
            <div className="md:col-span-5 flex flex-col items-center text-center space-y-4">
              {coverSrc ? (
                <img
                  src={coverSrc}
                  alt={activeTrack.title}
                  className="w-64 h-64 sm:w-72 sm:h-72 rounded-3xl object-cover border border-white/15 shadow-2xl"
                />
              ) : (
                <div className="w-64 h-64 rounded-3xl bg-white/[0.06] border border-white/10 flex items-center justify-center">
                  <Disc3 className="w-20 h-20 text-zinc-500 animate-spin" />
                </div>
              )}
              <div>
                <h1 className="text-2xl font-bold text-white">{activeTrack.title}</h1>
                <p className="text-sm text-zinc-400 mt-1">
                  {activeTrack.artist} {activeTrack.album ? `· ${activeTrack.album}` : ''}
                </p>
              </div>
            </div>

            <div className="md:col-span-7 h-80 overflow-y-auto pr-2 space-y-3 text-center md:text-left">
              {lyrics.length > 0 ? (
                lyrics.map((line, i) => (
                  <p
                    key={i}
                    className={`transition-all duration-300 ${
                      i === activeLyricIdx
                        ? 'text-lg sm:text-xl font-bold text-white scale-[1.01]'
                        : 'text-sm text-zinc-500'
                    }`}
                  >
                    {line.text}
                  </p>
                ))
              ) : (
                <div className="h-full flex items-center justify-center text-sm text-zinc-500">
                  当前曲目暂无滚动歌词（纯音乐或待加载）
                </div>
              )}
            </div>
          </div>

          <CrossMediaBar
            title={activeTrack.album || activeTrack.title}
            currentDomain="music"
            onJump={onJumpCrossMedia}
          />
        </div>
      </div>
    );
  }

  const renderTrackRow = (track, listQueue, idx) => {
    const isPlayingThis = activeTrack?.id === track.id && activeTrack?.sourceId === track.sourceId;
    const favKey = `music::${track.sourceId}::${track.id}`;
    const isLiked = favorites.some((f) => f.key === favKey);
    return (
      <div
        key={`${track.sourceId}-${track.id}-${idx}`}
        onClick={() => onPlayTrack(track, listQueue, idx)}
        className={`group rounded-2xl border px-4 py-2.5 flex items-center justify-between gap-4 cursor-pointer transition-colors ${
          isPlayingThis
            ? 'border-white/25 bg-white/[0.1]'
            : 'border-white/[0.06] bg-[#111218]/80 hover:border-white/[0.14] hover:bg-white/[0.05]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className="w-6 text-center text-xs font-mono text-zinc-500">
            {isPlayingThis ? <Sparkles className="w-4 h-4 text-white inline" /> : idx + 1}
          </span>
          {track.cover ? (
            <img src={track.cover} alt="" className="w-10 h-10 rounded-xl object-cover shrink-0" />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] flex items-center justify-center shrink-0">
              <Music2 className="w-4 h-4 text-zinc-400" />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">{track.title}</div>
            <div className="text-xs text-zinc-400 truncate">
              {track.artist} {track.album ? `· ${track.album}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
          <span className="hidden sm:inline px-2 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400">
            {track.sourceName}
          </span>
          <button
            onClick={() =>
              onToggleFavorite({
                key: favKey,
                mediaType: 'music',
                title: track.title,
                artist: track.artist,
                album: track.album,
                cover: track.cover,
                id: track.id,
                picId: track.picId,
                urlId: track.urlId,
                lyricId: track.lyricId,
                provider: track.provider,
                sourceId: track.sourceId,
                sourceName: track.sourceName,
                category: 'music',
              })
            }
            className={`p-1.5 rounded-lg hover:bg-white/[0.08] cursor-pointer ${
              isLiked ? 'text-rose-400' : 'text-zinc-400 hover:text-white'
            }`}
            title="收藏到我喜欢"
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-rose-400' : ''}`} />
          </button>
          <button
            onClick={() => handleDownloadTrack(track)}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            title="下载无损 / 歌词"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            onClick={() => onPlayTrack(track, listQueue, idx)}
            className="w-8 h-8 rounded-full bg-white text-black hover:bg-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
          </button>
        </div>
      </div>
    );
  };

  if (subPage === 'discover') {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-8 pb-20">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Hi-Res Audio</p>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
              <Music2 className="w-5 h-5 text-zinc-300" />
              无损音乐 · ACG 原声推荐
            </h1>
          </div>
          {activeTrack && (
            <button
              onClick={onOpenStage}
              className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              打开歌词舞台
            </button>
          )}
        </div>

        {dlStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {dlStatus}
          </div>
        )}

        {loadingDiscover ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
          </div>
        ) : (
          <div className="space-y-8">
            {discover.sections.map((sec) => (
              <section key={sec.key} className="space-y-3">
                <h2 className="text-base font-bold text-white">{sec.title}</h2>
                <div className="space-y-2">
                  {sec.items.map((t, i) => renderTrackRow(t, sec.items, i))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (subPage === 'search') {
    const allTracks = searchResults.flatMap((g) => g.items || []);
    const visibleTracks =
      selectedSourceId === 'ALL'
        ? allTracks
        : searchResults.find((g) => g.sourceId === selectedSourceId)?.items || [];

    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Music Search</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Search className="w-5 h-5 text-zinc-300" />
            {searchQuery ? `“${searchQuery}” 的音乐检索结果` : '全网音源搜索'}
          </h1>
        </div>

        {dlStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {dlStatus}
          </div>
        )}

        {searchResults.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setSelectedSourceId('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer ${
                selectedSourceId === 'ALL'
                  ? 'bg-white/[0.13] border-white/20 text-white'
                  : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
              }`}
            >
              全部 ({allTracks.length})
            </button>
            {searchResults.map((g) => (
              <button
                key={g.sourceId}
                onClick={() => setSelectedSourceId(g.sourceId)}
                className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer ${
                  selectedSourceId === g.sourceId
                    ? 'bg-white/[0.13] border-white/20 text-white'
                    : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
                }`}
              >
                {g.sourceName} ({g.items?.length || 0})
              </button>
            ))}
          </div>
        )}

        {searchLoading ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
          </div>
        ) : visibleTracks.length > 0 ? (
          <div className="space-y-2">
            {visibleTracks.map((t, i) => renderTrackRow(t, visibleTracks, i))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            在顶部搜索框输入歌名、歌手或动漫番名即可检索无损曲库。
          </div>
        )}
      </div>
    );
  }

  if (subPage === 'library') {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-8 pb-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Music Library</p>
            <h1 className="text-2xl font-bold text-white">我喜欢的音乐与自建歌单</h1>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newPlaylistName.trim()) return;
              const next = [...playlists, { id: `pl-${Date.now()}`, name: newPlaylistName.trim(), tracks: [] }];
              setPlaylists(await window.animeBox.music.playlistsSave(next));
              setNewPlaylistName('');
            }}
            className="flex gap-2"
          >
            <input
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="新建歌单名..."
              className="h-9 px-3 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-white focus:outline-none"
            />
            <button type="submit" className="h-9 px-3.5 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1 cursor-pointer">
              <Plus className="w-3.5 h-3.5" />
              新建
            </button>
          </form>
        </div>

        {playlists.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {playlists.map((pl) => (
              <div key={pl.id} className="rounded-2xl border border-white/[0.08] bg-[#111218] p-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-white">{pl.name}</div>
                  <div className="text-xs text-zinc-500">{pl.tracks?.length || 0} 首曲目</div>
                </div>
                <button
                  onClick={async () => setPlaylists(await window.animeBox.music.playlistsSave(playlists.filter((x) => x.id !== pl.id)))}
                  className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {likedSongs.length > 0 ? (
          <div className="space-y-2">{likedSongs.map((t, i) => renderTrackRow(t, likedSongs, i))}</div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            还没有收藏曲目，点击曲目旁的爱心即可加入歌单。
          </div>
        )}
      </div>
    );
  }

  // Music Sources
  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
      <div>
        <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Audio Providers</p>
        <h1 className="text-2xl font-bold text-white">无损音源管理</h1>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sources.map((src) => {
          const enabled = src.enabled !== false;
          return (
            <div key={src.id} className="rounded-2xl border border-white/[0.08] bg-[#111218] p-4 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-white">{src.name}</span>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">{src.tag}</span>
                </div>
                <div className="text-xs text-zinc-500 mt-1">Provider: {src.provider}</div>
              </div>
              <button
                onClick={async () => {
                  const next = sources.map((s) => (s.id === src.id ? { ...s, enabled: !enabled } : s));
                  setSources(await window.animeBox.music.sourcesSave(next));
                }}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                  enabled ? 'bg-emerald-500' : 'bg-white/[0.14]'
                }`}
              >
                <div className={`w-5 h-5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
