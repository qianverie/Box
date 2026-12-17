import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, RotateCw, Plus, Star, Volume2, VolumeX, Ellipsis, Check, X } from 'lucide-react';
import Overlay from './Overlay.jsx';
import { siteAddress, sameBookmark, moveBookmark, mergeDefaults } from '../core/siteBookmarks.mjs';
import './siteBookmarks.css';

function BookmarkEditor({ dialog, sites, save, close, busy, error }) {
  const { site, remove } = dialog;
  const [name, setName] = useState(site?.name ?? dialog.name ?? '');
  const [url, setUrl] = useState(site?.url ?? dialog.url ?? '');
  const [theme, setTheme] = useState(site?.theme ?? dialog.theme ?? 'auto');
  const [filter, setFilter] = useState(site?.filter ?? dialog.filter ?? 'smart');
  const [invalid, setInvalid] = useState('');
  const label = remove ? '移除收藏' : site ? '编辑站点' : dialog.url ? '收藏当前网页' : '添加站点';
  const submit = event => {
    event.preventDefault();
    if (busy) return;
    if (remove) return save(sites.filter(p => p.id !== site.id));
    const address = siteAddress(url);
    if (!address) return setInvalid('请输入有效的 HTTP 或 HTTPS 网页地址');
    const existing = sameBookmark(sites.filter(p => p.id !== site?.id), address.href);
    if (existing) return setInvalid('该网页已收藏为「' + existing.name + '」');
    const next = {
      ...(site || {id:crypto.randomUUID(), kind:'custom'}),
      name:name.trim() || address.hostname.replace(/^www\./, ''), url:address.href, theme, filter,
    };
    save(site ? sites.map(p => p.id === site.id ? next : p) : [...sites, next],
      site || dialog.url ? undefined : next.id);
  };
  return <Overlay variant="site-editor" label={label} onClose={close}>
    <form onSubmit={submit} onChange={() => setInvalid('')}>
      <header><strong>{label}</strong><button aria-label="关闭" type="button" onClick={close}><X size={18}/></button></header>
      {remove ? <p>从收藏中移除「{site.name}」并关闭它的网页标签？</p> : <>
        <label>网址<input value={url} autoComplete="off" spellCheck={false} placeholder="https://"
          data-first-focus={!site && !dialog.url || undefined} onChange={e => setUrl(e.target.value)}/></label>
        <label>名称<input value={name} maxLength={100} data-first-focus={!!(site || dialog.url) || undefined}
          placeholder={siteAddress(url)?.hostname || '使用网站域名'} onChange={e => setName(e.target.value)}/></label>
        <label>主题<select value={theme} onChange={e => setTheme(e.target.value)}>
          <option value="auto">跟随主界面</option><option value="dark">深色</option>
          <option value="light">浅色</option><option value="original">网站原样</option>
        </select></label>
        <label>广告过滤<select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="off">关闭</option><option value="basic">基础净化</option>
          <option value="smart">智能净化</option>
        </select></label>
      </>}
      {(invalid || error) && <p role="alert">{invalid || error}</p>}
      <footer><button type="button" data-first-focus={remove || undefined} onClick={close}>取消</button>
        <button type="submit" disabled={busy}>{remove ? '移除' : site ? '保存' : dialog.url ? '收藏' : '添加并打开'}</button>
      </footer>
    </form>
  </Overlay>;
}

function SiteMenu({ anchor, children, dismiss }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    node.showPopover();
    const rect = node.getBoundingClientRect();
    node.style.left = Math.max(6, Math.min(anchor.x, innerWidth - rect.width - 8)) + 'px';
    node.style.top = Math.max(6, Math.min(anchor.y, innerHeight - rect.height - 8)) + 'px';
    node.querySelector('button')?.focus({preventScroll:true});
    return () => node.hidePopover();
  }, [anchor]);
  return <div ref={ref} popover="auto" className="il-window-options site-options app-no-drag" onClick={dismiss}
    onKeyDown={e => {
      if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const buttons = [...e.currentTarget.querySelectorAll('button')];
      buttons[(buttons.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }}>
    {children}
  </div>;
}

export default function SiteToolbar({ sites, active, current, view, onSelect, onSave, onHome, muted, setMuted, saving, setSaving }) {
  const [slot, setSlot] = useState(null);
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const strip = useRef(null);
  const dragging = useRef(null);
  const [target, setTarget] = useState(null);
  const bookmarked = sameBookmark(sites, current?.url);
  const menuSite = menu?.site;
  useLayoutEffect(() => setSlot(document.getElementById('platform-toolbar')), []);
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const show = () => el.querySelector('[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    const resize = new ResizeObserver(show);
    resize.observe(el);
    show();
    return () => resize.disconnect();
  }, [slot, active?.id, sites]);
  const open = data => { setError(''); setDialog(data); };
  const options = (event, site) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({site, x:site ? rect.left : rect.right - 194, y:rect.bottom + 3});
  };
  const save = async (next, select) => {
    if (busy || next === sites) return;
    setBusy(true);
    setError('');
    try {
      await onSave(next, select);
      setDialog(null);
    } catch (err) {
      setError(err.message?.split('Error: ').pop() || '收藏保存失败');
    } finally { setBusy(false); }
  };
  const restore = async () => {
    try { await save(mergeDefaults(sites, await window.animeBox.platforms.defaults())); }
    catch { setError('无法读取默认站点'); }
  };
  const reorder = (from, to) => save(moveBookmark(sites, from, to));
  const tools = <div className="site-bar app-no-drag">
    <div className="il-sites" ref={strip} aria-label="站点收藏"
      onWheel={e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
      {sites.map((site, index) => <button type="button" key={site.id} title={site.name}
        data-site={site.id} aria-current={active?.id === site.id ? 'page' : undefined}
        data-drop={target === site.id || undefined} draggable={!busy}
        onKeyDown={e => {
          if (!e.altKey || !['ArrowLeft','ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          reorder(site.id, sites[index + (e.key === 'ArrowLeft' ? -1 : 1)]?.id);
        }}
        onDragStart={e => {
          dragging.current = site.id;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', site.name);
        }}
        onDragOver={e => { if (dragging.current) { e.preventDefault(); setTarget(site.id); } }}
        onDrop={e => {
          e.preventDefault();
          reorder(dragging.current, site.id);
          dragging.current = null; setTarget(null);
        }}
        onDragEnd={() => {dragging.current = null; setTarget(null);}}
        onContextMenu={e => options(e, site)}
        onClick={() => onSelect(site.id)}><span>{site.name}</span></button>)}
    </div>
    <button type="button" className="site-add" title="添加站点" aria-label="添加站点" onClick={() => open({})}><Plus size={17}/></button>
    {active && <div className="site-controls">
      <button title="后退" disabled={!current?.canGoBack} onClick={() => view()?.canGoBack() && view().goBack()}><ArrowLeft size={16}/></button>
      <button title="前进" disabled={!current?.canGoForward} onClick={() => view()?.canGoForward() && view().goForward()}><ArrowRight size={16}/></button>
      <button title="刷新" aria-busy={!!current?.loading} onClick={() => view()?.reload()}><RotateCw size={15} className={current?.loading ? 'animate-spin' : ''}/></button>
      <button title={muted ? '取消静音' : '静音'} onClick={() => setMuted(!muted)}>
        {muted ? <VolumeX size={16}/> : <Volume2 size={16}/>}
      </button>
      <button title={bookmarked ? '编辑当前收藏' : '收藏当前网页'} disabled={!current?.url}
        onClick={() => open(bookmarked ? {site:bookmarked} : {...current, theme:active.theme, filter:active.filter})}>
        <Star size={16} fill={bookmarked ? 'currentColor' : 'none'}/>
      </button>
      <button title="更多站点选项" aria-label="更多站点选项" onClick={e => options(e)}><Ellipsis size={18}/></button>
    </div>}
  </div>;
  return <>
    {slot ? createPortal(tools, slot) : tools}
    {!active && <div className="sites-empty"><button onClick={restore} disabled={busy}>恢复默认站点</button></div>}
    {menu && <SiteMenu anchor={menu} dismiss={() => setMenu(null)}>
      {menuSite ? <>
        <button onClick={() => open({site:menuSite})}>编辑站点</button>
        {sites[0] !== menuSite && <button onClick={() => reorder(menuSite.id, sites[0].id)}>移到首位</button>}
        <button onClick={() => open({site:menuSite, remove:true})}>移除收藏</button>
      </> : <>
        <button onClick={onHome}>打开收藏地址</button>
        <button onClick={() => window.animeBox.browser.openExternal(current?.url || active.url)}>在默认浏览器中打开</button>
        <button aria-pressed={saving} onClick={() => setSaving(!saving)}>节省内存{saving && <Check size={15}/>}</button>
        <button onClick={restore}>恢复默认站点</button>
      </>}
    </SiteMenu>}
    {dialog && <BookmarkEditor {...{dialog, sites, save, busy, error}} close={() => !busy && setDialog(null)}/>}
    {!dialog && error && <button role="alert" className="site-error" onClick={() => setError('')}>{error}</button>}
  </>;
}
