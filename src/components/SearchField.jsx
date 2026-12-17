import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Loader2, X } from 'lucide-react';
import Overlay from './Overlay';
import { useModules } from '../modules';
import { failedSource, searchIssue } from '../core/navigation.mjs';

function verificationPage(group) {
  if (group.issue !== 'verify' || !group.verificationUrl) return;
  try {
    const link = new URL(group.verificationUrl);
    if (/^https?:$/.test(link.protocol) && !link.username && !link.password) return link.href;
  } catch { /* Do not offer an invalid or non-web destination. */ }
}

export function SearchFeedback({ search, onRetry, onRetrySource, aggregate = true }) {
  if (aggregate && search.loading && !search.retrying) {
    return <div className="il-search-progress" data-search-progress="" role="status">
      <Loader2 size={16} className="animate-spin" aria-hidden="true"/>
      {search.total ? `已检查 ${search.results.length} / ${search.total} 个来源` : '正在搜索'}
    </div>;
  }
  const issue = searchIssue(search);
  if (!issue) return null;
  const sources = search.results.filter(failedSource);
  return <section className="il-retry" aria-label="搜索状态">
    {issue.failures.length ? <details open={issue.unavailable || undefined}>
      <summary>{issue.label}</summary>
      {issue.failures.map(({name, reason}, i) => {
        const group = sources[i];
        const site = verificationPage(group);
        return <div className="il-retry-row" key={group.sourceId || i}>
          <span>{name}</span><span>{reason}</span>
          {site && <button aria-label={'打开' + name + '验证页'}
            onClick={() => window.animeBox.browser.openSiteWindow(site, name + ' · 原站验证')}>原站验证</button>}
          {onRetrySource && group.sourceId && <button data-retry-source={group.sourceId}
            aria-label={'重试' + name} disabled={search.loading}
            onClick={() => onRetrySource(group.sourceId)}>
            {search.retrying === group.sourceId ? '重试中' : '重试'}
          </button>}
        </div>;
      })}
    </details> : <span role="status">{issue.label}</span>}
    {(!onRetrySource || issue.unavailable || search.failed) &&
      <button disabled={search.loading} onClick={onRetry}>重新搜索</button>}
  </section>;
}

const labels = {
  comic:'漫画名或作者', novel:'书名或作者', video:'番剧、电影或电视剧', music:'歌名、歌手或专辑',
};

export function focusSearch() {
  const input = document.querySelector('[data-page-search] input');
  if (!input) return false;
  input.closest('main')?.scrollTo({ top:0, behavior:'instant' });
  input.focus();
  input.select();
  return true;
}

export function SearchField({ target, value, onChange, onSubmit, onClear, quick = false, filled = false }) {
  const input = useRef(null);
  useLayoutEffect(() => {
    if (!quick && !filled) focusSearch();
  }, [target.id, quick]);
  const label = labels[target.id] || target.searchPlaceholder;
  return <form role="search" aria-label={target.name} className="il-query"
    data-page-search={quick ? undefined : ''} data-filled={filled}
    onSubmit={e => {
      e.preventDefault();
      if (value.trim()) onSubmit(value.trim());
    }}>
    <input data-first-focus ref={input} aria-label={'搜索' + target.name} aria-keyshortcuts="Control+K"
      placeholder={label} autoComplete="off" spellCheck={false} value={value}
      onChange={e => onChange(e.target.value)}/>
    {(value || filled) && <button type="button" title="清除" aria-label="清除搜索"
      onClick={() => { onClear(); input.current.focus(); }}><X size={19}/></button>}
    <button type="submit" aria-label="搜索" title="搜索" disabled={!value.trim()}><ArrowRight/></button>
  </form>;
}

export function QuickSearch({ domain, search, close, submit }) {
  const registry = useModules();
  const [id, choose] = useState(registry.searchTarget(domain)?.id);
  const [value, change] = useState(search.draft);
  const target = registry.searchable.find(mod => mod.id === id) || registry.searchable[0];
  if (!target) return null;
  return <Overlay label="快速搜索" variant="il-quick" onClose={close}>
    <div className="il-quick-targets">
      {registry.searchable.map(mod => <button key={mod.id} aria-pressed={target.id === mod.id}
        onClick={e => {
          choose(mod.id);
          e.currentTarget.closest('dialog').querySelector('input').focus();
        }}>{mod.name}</button>)}
      <button onClick={close} aria-label="关闭快速搜索"><X size={18}/></button>
    </div>
    <SearchField quick target={target} value={value} onChange={change} onClear={() => change('')}
      onSubmit={q => { close(); submit(target.id,q); }}/>
  </Overlay>;
}
