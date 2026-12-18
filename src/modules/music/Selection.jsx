import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GripVertical, ListChecks } from 'lucide-react';
import { isCloudSong, isLocalSong } from './flow/library.mjs';

export {isCloudSong};
export const canCollect = track => !track?.unavailable && (isCloudSong(track) || isLocalSong(track));
const sameOrder = (a,b) => a === b || (a.length === b.length && a.every((row,i) =>
  String(row?.id) === String(b[i]?.id) && row?.sourceId === b[i]?.sourceId));

// The queue may contain the same song more than once. Selection and dragging
// refer to slots in the full list, never to a song ID or a rendered page.
export function useSelection(rows) {
  const [state,set] = useState(null);
  const [notice,report] = useState('');
  const changed = state && !sameOrder(state.base, rows);
  const active = !!state && !changed;
  const checked = active ? state.checked : new Set();
  const indices = [...checked].sort((a,b) => a-b);
  const songs = indices.map(i => rows[i]);
  const cancel = () => set(null);
  useEffect(() => {
    if (changed) { set(null); report('列表已更新，请重新选择'); }
  }, [changed]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => report(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const toggle = index => {
    if (!active || state.busy) return;
    const next = new Set(checked);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    set({...state, checked:next, confirm:false});
  };
  return {active, checked, indices, songs, cancel, toggle, notice, report, total:rows.length,
    busy:!!state?.busy, confirm:!!state?.confirm,
    start() { report(''); set({base:rows, checked:new Set()}); },
    all() { set({...state, checked:checked.size === rows.length ? new Set() : new Set(rows.keys())}); },
    update(patch) { set(prev => prev && {...prev, ...patch}); },
  };
}

export function SelectionBar({selection, open, transport, queue, onRemove, removeLabel, question}) {
  const {active, songs, indices, total, cancel, busy, confirm, notice, report, update} = selection;
  if (!active) return <>
    {notice && <output role="status">{notice}</output>}
    <button type="button" onClick={selection.start} className="il-select-start"><ListChecks size={17}/>多选</button>
  </>;
  const count = songs.length;
  const unsupported = !songs.every(canCollect);
  const tooMany = count > 10000;
  async function perform(action, success) {
    if (busy || !count) return;
    update({busy:true});
    report('');
    try {
      const result = await action();
      if (result !== false) {
        cancel();
        if (success) report(success);
      }
    } catch (error) {
      report(error?.message || '批量操作失败，请重试');
    } finally {
      update({busy:false, confirm:false});
    }
  }
  return <div className="il-select-bar" role="group" aria-label="批量操作" aria-busy={busy}>
    {confirm && onRemove ? <>
      <span>{question(count)}</span>
      <button type="button" disabled={busy} onClick={() => update({confirm:false})}>取消</button>
      <button type="button" className="il-col-primary" disabled={busy}
        onClick={() => perform(() => onRemove(songs, indices))}>确认移除</button>
    </> : <>
      <button type="button" disabled={busy} onClick={selection.all}>{count === total ? '取消全选' : '全选'}</button>
      <span>已选 {count} / {total}</span>
      {open && <button type="button" disabled={!count || unsupported || busy}
        onClick={() => { open({kind:'collections', tracks:songs}); cancel(); }}>加入歌单</button>}
      {transport && !queue && <button type="button" disabled={!count || unsupported || tooMany || busy}
        onClick={() => perform(() => transport.dispatch('queueAppend', songs), '已加入队列 · ' + count + ' 首')}>加入队列</button>}
      {onRemove && <button type="button" disabled={!count || busy || (queue && tooMany)}
        onClick={() => update({confirm:true})}>{removeLabel}</button>}
      <button type="button" disabled={busy} onClick={cancel}>取消</button>
      {unsupported && <span>所选歌曲中有失效记录，请取消勾选后再添加。</span>}
      {tooMany && <span>队列每次最多处理 10000 首。</span>}
    </>}
    {notice && <span role="alert">{notice}</span>}
  </div>;
}

export function SelectionRow({selection, track, index, offset = 0}) {
  const title = track?.title || '未命名歌曲';
  const checked = selection.checked.has(index);
  return <label className="il-select-row" data-checked={checked || undefined}>
    <input type="checkbox" aria-label={'选择 ' + title} checked={checked} disabled={selection.busy}
      onChange={() => selection.toggle(index)}/>
    <span>{index + offset + 1}</span>
    <span><strong title={title}>{title}</strong>
      <span>{[track?.artist, track?.album].filter(Boolean).join(' · ')}</span>
    </span>
  </label>;
}

export function moved(rows, from, to) {
  const next = rows.slice();
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

// Only a grab that started inside this particular list can drop here. No file,
// track or account data goes into the system drag payload.
export function useReorder(rows, move) {
  const source = useRef(null);
  const [target, mark] = useState(null);
  const focus = useRef(null);
  const handle = useRef(null);
  const reset = () => { source.current = null; mark(null); };
  const valid = () => move && source.current && sameOrder(source.current.base, rows);
  useLayoutEffect(() => {
    if (focus.current != null && handle.current) {
      handle.current.focus({preventScroll:true});
      handle.current.scrollIntoView?.({block:'nearest'});
      focus.current = null;
    }
  });
  useEffect(() => {
    if (source.current && !valid()) reset();
  }, [rows, !!move]);
  function row(index) {
    if (!move) return {};
    return {
      'data-order-target':target === index && valid() ? source.current.index < index ? 'after' : 'before' : undefined,
      onDragOver(e) {
        if (!valid() || source.current.index === index) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        mark(index);
      },
      onDragLeave(e) {
        if (index === target && (!e.relatedTarget?.nodeType || !e.currentTarget.contains(e.relatedTarget))) mark(null);
      },
      onDrop(e) {
        if (!valid()) return;
        e.preventDefault();
        const from = source.current.index;
        reset();
        if (from !== index) move(from, index);
      },
    };
  }
  function grip(index, title) {
    if (!move || rows.length < 2) return null;
    return <button type="button" draggable className="il-order-grip" aria-label={'拖动排序 ' + title}
      title="拖动排序，或用上下方向键移动" ref={focus.current === index ? handle : null}
      onDragStart={e => {
        source.current = {base:rows, index};
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-interlude-position', String(index));
        }
      }} onDragEnd={reset}
      onKeyDown={e => {
        const to = {ArrowUp:index-1, ArrowDown:index+1, Home:0, End:rows.length-1}[e.key];
        if (to == null || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (to >= 0 && to < rows.length && to !== index) {
          focus.current = to;
          move(index,to);
        }
      }}><GripVertical size={18}/></button>;
  }
  return {row, grip};
}
