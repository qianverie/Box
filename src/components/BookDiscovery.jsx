import { usePageState } from '../core/ViewFrame.jsx';
import React from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCw } from 'lucide-react';
import { shelfPage } from '../core/shelfPage.mjs';

import Jacket from './Jacket.jsx';

export function BookDiscovery({ domain, items, loading, retry, onOpen }) {
  const comic = domain === 'comic';
  const [page, setPage] = usePageState('page', 0);
  const { index, count, rows } = shelfPage(items, page, comic ? 7 : 11);

  function book(item, lead = false, position = 0) {
    const credit = comic ? item.remarks || item.sourceName : item.author || item.remarks || item.sourceName;
    return <button key={item.sourceId + ':' + item.detailUrl + ':' + position}
      data-view-item={item.sourceId + ':' + item.detailUrl}
      className={lead ? 'il-lead' : 'il-book'} title={[item.title, credit].filter(Boolean).join(' · ')}
      onClick={() => onOpen(item)}>
      {lead && !comic ? <span className="il-binding"><Jacket item={item} priority/></span> : <Jacket item={item} priority={lead}/>}
      <span className="il-caption">
        <strong>{item.title}</strong>
        {credit && credit !== item.title && <span>{credit}</span>}
      </span>
      {lead && <ArrowUpRight aria-hidden="true"/>}
    </button>;
  }

  return <section className={'il-books il-' + domain}>
    <div className="il-sectionhead">
      <h1>{comic ? '热门漫画' : '精选小说'}</h1>
      {count > 1 && <div className="il-paging">
        <button aria-label="上一页" disabled={index === 0} onClick={() => setPage(index-1)}><ArrowLeft/></button>
        <output aria-live="polite">{index+1} / {count}</output>
        <button aria-label="下一页" disabled={index+1 >= count} onClick={() => setPage(index+1)}><ArrowRight/></button>
      </div>}
    </div>
    {loading || !rows.length ? <div className="il-empty" role="status">
      {loading ? '加载中…' : <>暂无推荐<button onClick={retry}><RotateCw size={15}/>重试</button></>}
    </div> : <div key={index} className="il-spread">
      {book(rows[0], true)}
      <div className="il-editions" style={{ "--book-rows":Math.max(3,Math.ceil((rows.length-1)/2)) }}>
        {rows.slice(1).map((item,i) => book(item,false,i+1))}
      </div>
    </div>}
  </section>;
}
