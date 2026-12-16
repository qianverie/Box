import React, { useState } from 'react';
import { X, ArrowUpRight, Moon, Sun, FolderOpen, EyeOff } from 'lucide-react';
import ModuleManager from './ModuleManager';
import BlockRules from './BlockRules';
import Overlay from './Overlay';
import { useModules } from '../modules';

function Choice({ label, value, options, select }) {
  return <div className="il-choice" role="group" aria-label={label}>
    {options.map(([id, text, Icon]) => <button key={id} aria-pressed={value === id}
      onClick={() => { if (id !== value) select(id); }}>
      {Icon && <Icon size={15}/>}{text}
    </button>)}
  </div>;
}

export default function SettingsModal({ open, ...props }) {
  return open ? <Preferences {...props}/> : null;
}

function Preferences({ settings, stats, onUpdate, onBackupImported, onLaunch, onOpenSourceManager, onClose, onClearStats }) {
  const { sourceManagers, get } = useModules();
  const pages = ['通用', ...(get('video') ? ['播放'] : []), '模块管理',
    ...(sourceManagers.length ? ['来源'] : []), '拦截', '数据'];
  const [active, choose] = useState('通用');
  const page = pages.includes(active) ? active : '通用';
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (key, label, fallback = true, hint = null) => {
    const checked = settings[key] ?? fallback;
    return <div className="il-pref-row">
      <span>{label}</span>{hint}
      <button role="switch" aria-checked={checked} aria-label={label} className="il-toggle"
        onClick={() => onUpdate({[key]: !checked})}><i/></button>
    </div>;
  };

  async function dataAction(action) {
    setMessage('');
    setBusy(true);
    try {
      if (action === 'directory') {
        const updated = await window.animeBox.downloads.chooseDir();
        if (updated?.downloadDir) await onUpdate({ downloadDir:updated.downloadDir });
        return;
      }
      const res = await window.animeBox.backup[action]();
      if (!res?.ok) return;
      if (action === 'import') await onBackupImported?.();
      setMessage(action === 'export' ? '已导出到 ' + res.filePath : '备份已恢复');
    } catch (err) {
      setMessage(err.message || '操作失败');
    } finally { setBusy(false); }
  }

  return <Overlay label="设置" variant="il-preferences" onClose={onClose}>
    <div className="il-pref-side">
      <h2>设置</h2>
      <nav aria-label="设置分类">
        {pages.map((name, i) => <button key={name} data-first-focus={i === 0 ? '' : undefined}
          aria-current={name === page ? 'page' : undefined} onClick={() => choose(name)}>{name}</button>)}
      </nav>
    </div>
    <button className="il-pref-close" aria-label="关闭设置" onClick={onClose}><X size={19}/></button>
    <section key={page} className="il-pref-main" aria-label={page}>
      {page === '通用' && <>
        <h3>外观</h3>
        <div className="il-pref-row"><span>主题</span>
          <Choice label="主题" value={settings.theme === 'light' ? 'light' : 'dark'}
            options={[['dark','深色',Moon],['light','浅色',Sun]]} select={theme => onUpdate({theme})}/>
        </div>
        {document.documentElement.hasAttribute('data-windows') &&
          toggle('nativeTitleBar','Windows 原生标题栏',false,<span>重启生效</span>)}
        <h3>启动与窗口</h3>
        {toggle('showWelcomeOnStartup','启动时打开 Interlude 首页')}
        {toggle('minimizeToTray','关闭时暂停播放并最小化到托盘')}
        {toggle('bossKeyEnabled','全局隐藏快捷键',true,<kbd>Ctrl + Shift + H</kbd>)}
        <button className="il-pref-action" onClick={() => { onClose(); window.animeBox.browser.bossHide(); }}>
          <EyeOff size={16}/>立即隐藏窗口
        </button>
      </>}
      {page === '播放' && <>
        <h3>视频播放</h3>
        {toggle('autoPlayNext','自动连播下一集')}
        <label className="il-pref-row"><span>默认倍速</span>
          <select value={settings.defaultSpeed ?? 1} onChange={e => onUpdate({defaultSpeed:Number(e.target.value)})}>
            {[.75,1,1.25,1.5,2].map(v => <option key={v} value={v}>{v}×</option>)}
          </select>
        </label>
        {['skipIntroSec','skipOutroSec'].map((key,i) => <label key={key} className="il-pref-row">
          <span>{i ? '跳过片尾' : '跳过片头'}</span>
          <input type="number" min={0} max={300} value={settings[key] ?? 0}
            onChange={e => onUpdate({[key]:Math.min(300, Math.max(0, Number(e.target.value) || 0))})}/>秒
        </label>)}
        <h3>视频源</h3>
        {toggle('autoSelectBestSource','自动优选与切换视频源')}
        {toggle('enableMovieSources','启用电影、电视剧与综艺')}
        {toggle('useStreamProxy','本地流媒体防盗链代理')}
      </>}
      {page === '模块管理' && <ModuleManager onLaunch={onLaunch} showWelcome={settings.showWelcomeOnStartup !== false}/>}
      {page === '来源' && <>
        <h3>来源与规则</h3>
        {sourceManagers.map(mod => <button className="il-pref-row" key={mod.id}
          onClick={() => onOpenSourceManager(mod.id)}>
          <span>{mod.sourceLabel}</span><ArrowUpRight size={18}/>
        </button>)}
      </>}
      {page === '拦截' && <>
        <h3>广告与弹窗</h3>
        {toggle('adBlockEnabled','拦截广告与弹窗')}
        {get('video') && toggle('filterM3u8Ads','跳过 M3U8 贴片广告')}
        <BlockRules stats={stats} settings={settings} onUpdateSettings={onUpdate} onClearStats={onClearStats}/>
      </>}
      {page === '数据' && <>
        <h3>离线缓存</h3>
        <button disabled={busy} className="il-pref-row" onClick={() => dataAction('directory')}>
          <span title={settings.downloadDir}>{settings.downloadDir || '默认下载目录'}</span>
          <FolderOpen size={16}/>更改
        </button>
        <h3>备份与恢复</h3>
        {['export','import'].map((action,i) => <button key={action} className="il-pref-row"
          disabled={busy} onClick={() => dataAction(action)}>
          <span>{i ? '从备份恢复' : '导出备份'}</span><ArrowUpRight size={18}/>
        </button>)}
        {message && <p role="status">{message}</p>}
      </>}
    </section>
  </Overlay>;
}
