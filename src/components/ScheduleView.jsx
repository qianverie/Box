import React, { useMemo, useState } from 'react';
import { CalendarDays, RefreshCw, Search } from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';

export default function ScheduleView({ calendar, loading, onRefresh, onSelectAnime }) {
  const days = calendar?.days || [];
  const jsDay = new Date().getDay();
  const todayBgmId = jsDay === 0 ? 7 : jsDay;

  const [selectedDay, setSelectedDay] = useState(todayBgmId);
  const [filterText, setFilterText] = useState('');

  const activeDayObj = useMemo(() => {
    return days.find((d) => d.weekday?.id === selectedDay) || days[0];
  }, [days, selectedDay]);

  const filteredItems = useMemo(() => {
    const items = activeDayObj?.items || [];
    const q = filterText.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        (i.nameCn || '').toLowerCase().includes(q) ||
        (i.name || '').toLowerCase().includes(q)
    );
  }, [activeDayObj, filterText]);

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Weekly Broadcast</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            <CalendarDays className="w-5 h-5 text-zinc-300" />
            每周新番时间表
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            数据同步 Bangumi 番组计划 · 点击任意卡片即可自动聚合多源检索播放
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="筛选当天番剧..."
              className="h-9 pl-8 pr-3 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25 focus:bg-white/[0.07] transition-all"
            />
          </div>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {/* Weekday Tabs - Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
        {days.map((day) => {
          const isActive = day.weekday?.id === (activeDayObj?.weekday?.id ?? selectedDay);
          const isToday = day.weekday?.id === todayBgmId;
          return (
            <button
              key={day.weekday?.id}
              onClick={() => setSelectedDay(day.weekday?.id)}
              className={`btn-tactile px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                isActive
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              <span>{day.weekday?.cn}</span>
              {isToday && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/25 text-emerald-300 text-[10px] leading-none">
                  今天
                </span>
              )}
              <span className="text-[11px] opacity-55">({day.items?.length || 0})</span>
            </button>
          );
        })}
      </div>

      {/* Grid */}
      {loading && !days.length ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div key={idx} className="aspect-[2/3] rounded-2xl bg-white/[0.04] animate-pulse" />
          ))}
        </div>
      ) : filteredItems.length > 0 ? (
        <div key={activeDayObj?.weekday?.id || selectedDay} className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {filteredItems.map((item) => (
            <AnimeCard
              key={item.id}
              title={item.nameCn}
              subtitle={item.airDate ? `开播 ${item.airDate}` : item.name}
              cover={item.cover}
              score={item.score ? item.score.toFixed(1) : null}
              badge={item.rank ? `#${item.rank}` : null}
              onClick={() => onSelectAnime(item.nameCn)}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
          这一天没有匹配的番剧条目。
        </div>
      )}
    </div>
  );
}
