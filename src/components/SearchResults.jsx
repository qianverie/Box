import React,{useMemo} from 'react';
import {ArrowLeft,Layers} from 'lucide-react';
import {usePageState} from '../core/ViewFrame.jsx';
import {sortItemsByRelevance} from '../utils/animeGrouping.js';
import {groupReadingWorks,readingCredit,readingRecordMatches} from '../core/readingWorks.mjs';
import {editionLabels} from '../core/searchIdentity.mjs';
import {assess,compactReadingRows,orderWorks,searchIntent} from '../core/workSearch.mjs';
import AnimeCard from './AnimeCard.jsx';

const defaults={filter:'match',sort:'original',covers:null};

export function WorkResults({query,rows,loading,open,children}) {
  const [saved,save]=usePageState('resultOptions',null);
  const options=saved?.query===query?saved:defaults;
  const update=patch=>save({...options,query,covers:null,...patch});
  const current=rows.find(row=>row.key===options.covers && row.variants);
  const matched=rows.filter(row=>row.primary);
  const originals=matched.filter(row=>row.kind==='original');
  const extras=matched.length<rows.length;
  const filter=options.filter==='all' && extras?'all':
    options.filter==='original' && originals.length?'original':'match';
  const visible=filter==='all'?rows:filter==='original'?originals:matched;
  const sorted=current?current.variants:orderWorks(visible,options.sort);
  const showOriginals=originals.length>0 && matched.length>originals.length;
  const showFilters=showOriginals || (extras && matched.length>0);
  const more=rows.length>0 && !matched.length;
  if (!rows.length && !children) return null;
  return <div className="il-work-results max-w-7xl mx-auto px-6 sm:px-10 py-8 pb-16">
    {current?<div className="il-search-meta">
      <button className="il-work-back" onClick={()=>update({})}><ArrowLeft size={17}/>{current.title}</button>
    </div>:<>
      {(children||showFilters||visible.length>1||more) && <div className="il-search-meta">
        {children}
        {showFilters && <div role="group" aria-label="筛选作品">
          <button aria-pressed={filter==='match'} onClick={()=>update({filter:'match'})}>匹配作品</button>
          {showOriginals && <button aria-pressed={filter==='original'} onClick={()=>update({filter:'original'})}>只看原作</button>}
          {extras && <button aria-pressed={filter==='all'} onClick={()=>update({filter:'all'})}>全部结果</button>}
        </div>}
        {more && <div className="il-work-miss">
          <span role="status">{loading?'正在搜索':'未找到直接匹配的作品'}</span>
          <button onClick={()=>update({filter:filter==='all'?'match':'all'})}>
            {filter==='all'?'收起其他结果':'查看其他结果'}
          </button>
        </div>}
        {visible.length>1 && <label className="il-work-order">
          <select aria-label="作品排序" value={options.sort} onChange={e=>update({sort:e.target.value})}>
            <option value="original">原作优先</option>
            <option value="match">按相关度</option>
            <option value="title">按名称</option>
          </select>
        </label>}
      </div>}
    </>}
    {sorted.length>0 && <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
      {sorted.map(row=><AnimeCard key={row.key} viewKey={row.key} title={row.title} subtitle={row.subtitle}
        cover={row.cover} badge={editionLabels[row.kind]} onClick={()=>open(row)}
        actionSlot={!current && row.variants && <button className="il-work-covers"
          title="查看同名条目" aria-label={'查看同名条目 '+row.title}
          onClick={()=>update({covers:row.key})}><Layers size={17}/></button>}/>)}
    </div>}
  </div>;
}

export function ReadingSearchResults({domain,query,results,sources,open,loading,history=[],favorites=[]}) {
  const rows=useMemo(()=>{
    const priority=new Map(sources.map((s,i)=>[s.id,s.priority??i+1]));
    const items=results.flatMap(group=>(group.items||[]).map(item=>({
      ...item,sourceId:group.sourceId||item.sourceId,sourceName:group.sourceName||item.sourceName,
      category:domain||item.category,
    })));
    const intent=searchIntent(query,domain);
    const known=new Map();
    const address=item=>JSON.stringify([item.sourceId,item.detailUrl]);
    for (const record of [...history,...favorites]) {
      const key=address(record);
      if (!known.has(key)) known.set(key,[]);
      known.get(key).push(record);
    }
    const groups=groupReadingWorks(sortItemsByRelevance(items,query,priority));
    return compactReadingRows(groups.map(({key,item})=>{
      const credits=[item.author,item.originalAuthor,item.artist].filter(Boolean);
      const versions=[item,...item.readingAlternates];
      return {key,item,...assess(item,intent),title:item.title,cover:item.cover,subtitle:readingCredit(item),
        preferred:versions.some(v=>known.get(address(v))?.some(r=>readingRecordMatches(v,r,item))),
        support:new Set(versions.map(v=>v.sourceId)).size,rank:priority.get(item.sourceId)??99,
        confidence:(credits.length?8:0)+(item.cover?4:0)+(item.status?2:0)+(item.intro?1:0)};
    }));
  },[query,results,sources,history,favorites,domain]);
  return <WorkResults query={query} rows={rows} loading={loading} open={row=>open(row.item)}/>;
}
