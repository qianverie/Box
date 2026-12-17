import React, { useState } from 'react';
import { ArrowDownLeft, Maximize2, Minimize2, Minus, PanelRight, Pin, PinOff, Square, Sun, Moon,
  SlidersHorizontal } from 'lucide-react';
import { command } from '../core/useWorkspace';
import { useModules } from '../modules';
import CompactPlayer from '../modules/music/CompactPlayer';

function Tool({ label, icon: Icon, onClick, active, text }) {
  return <button title={label} aria-label={label} aria-pressed={active} onClick={onClick}
    className={'app-no-drag inline-flex items-center justify-center gap-1 shrink-0 h-7 px-2 cursor-pointer rounded-lg transition-colors hover:bg-white/10 ' +
      (active ? 'text-emerald-300 bg-emerald-400/10' : 'text-zinc-300')}>
    <Icon size={14}/>{text}
  </button>;
}

export default function WindowBar({
  domain, theme, onThemeChange, subPage, onSubPageChange, isDetailView,
  recall, mini, toggleMini, compactable,
}) {
  const [opacity, setOpacity] = useState(100);
  const [pinned,setPinned] = useState(false);
  const mod = useModules().get(domain);
  const Icon = mod.icon;
  if (mini && domain === 'music') return <header className="record-header app-drag">
    <Tool label="靠右停放" icon={PanelRight} onClick={() => command('dock')}/>
    <Tool label={pinned ? '取消置顶' : '置顶'} active={pinned} icon={pinned ? PinOff : Pin}
      onClick={() => { command('pin', !pinned); setPinned(!pinned); }}/>
    <i aria-hidden="true"/>
    <Tool label="展开窗口" icon={Maximize2} onClick={toggleMini}/>
    <Tool label="收回主窗口" icon={ArrowDownLeft} onClick={recall}/>
    <div className="custom-window-controls">
      <Tool label="最小化" icon={Minus} onClick={() => command('minimize')}/>
      <Tool label="最大化或还原" icon={Square} onClick={() => command('maximize')}/>
    </div>
  </header>;
  return <header className="select-none shrink-0 text-xs bg-[#0a0b10] border-b border-white/10">
    <div onDoubleClick={e => { if (e.target === e.currentTarget) command('maximize'); }}
      className="app-drag flex items-center gap-0.5 h-10 px-2">
      <div className="pointer-events-none flex items-center gap-2 ml-2 mr-auto font-medium">
        <Icon size={15}/>{mod.name}
      </div>
      {!mini && <>
        <Tool label="窗口选项" icon={SlidersHorizontal} onClick={e => e.currentTarget.nextElementSibling.togglePopover()}/>
        <div popover="auto" className="il-window-options app-no-drag">
        <Tool label="切换主题" text={theme === 'dark' ? '浅色' : '深色'} icon={theme === 'dark' ? Sun : Moon} onClick={onThemeChange}/>
        <span className="text-zinc-400 ml-2 mr-1">透明度</span>
        <input title="窗口透明度" aria-label="窗口透明度" className="il-slider app-no-drag w-16 mr-2" type="range"
          aria-valuetext={`${opacity}%`} style={{ '--il-position': (opacity - 50) / (100 - 50) }}
          min="50" max="100" step="5" value={opacity} onChange={e => {
            const next = Number(e.target.value);
            setOpacity(next);
            command('opacity', next / 100);
          }}/>
        </div>
      </>}
      <Tool label="靠右停放" icon={PanelRight} onClick={() => command('dock')}/>
      <Tool label={pinned ? '取消置顶' : '置顶'} active={pinned} icon={pinned ? PinOff : Pin}
        onClick={() => { command('pin', !pinned); setPinned(!pinned); }}/>
      {compactable && <Tool label={mini ? '展开窗口' : '精简模式'} icon={mini ? Maximize2 : Minimize2}
        onClick={toggleMini} text={mini ? '展开' : '精简'}/>}
      <Tool label="收回主窗口" icon={ArrowDownLeft} onClick={recall} text="收回"/>
      <div className="custom-window-controls flex items-center gap-0.5">
        <i className="h-4 w-px mx-1 bg-white/10"/>
        <Tool label="最小化" icon={Minus} onClick={() => command('minimize')}/>
        <Tool label="最大化或还原" icon={Square} onClick={() => command('maximize')}/>
      </div>
    </div>
    {!mini && domain !== 'platforms' && <div className="flex items-center h-[47px] px-4 gap-2">
      <nav className="flex gap-1 mr-auto">
        {mod.tabs.map(tab => <button key={tab.id} onClick={() => onSubPageChange(tab.id)}
          className={'cursor-pointer px-3 py-1.5 rounded-lg whitespace-nowrap ' +
            (!isDetailView && (subPage === tab.id || tab.subpages?.includes(subPage)) ? 'bg-white/10 font-semibold text-white' : 'text-zinc-400 hover:bg-white/5')}>
          {tab.label}
        </button>)}
      </nav>

    </div>}
  </header>;
}

export function MusicRemote({ player, mini, expand }) {
  return <CompactPlayer variant={mini ? 'mini' : 'strip'} transport={player.transport}
    track={player.audioQueue[player.audioIndex]} resolved={player.resolvedTrack} onExpand={expand}/>;
}
