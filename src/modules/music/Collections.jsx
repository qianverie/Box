import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Cloud, HardDrive, Plus } from 'lucide-react';

const PAGE_SIZE = 40;
const messages = {
  create:'歌单已创建', rename:'歌单已重命名', delete:'已删除歌单', subscribe:'已取消收藏',
  add:'歌曲已加入', remove:'歌曲已移除', reorder:'顺序已保存',
};
const ids = tracks => tracks.map(t => String(t?.id));
const label = list => list.name || '未命名歌单';
const errorText = error => error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || '操作失败，请重试';
const sameSongs = (a, b) => a.length === b.length && a.every((t, i) => String(t?.id) === String(b[i]?.id));

function access(list, userId) {
  if (Number(list.specialType) === 5) return 'liked';
  if (Number(list.specialType || 0) !== 0 || !list.creatorId || !userId) return 'read';
  const own = String(list.creatorId) === String(userId);
  if (own && !list.subscribed) return 'edit';
  return !own && list.subscribed ? 'subscribed' : 'read';
}

// Never send a partial song order, including a list with missing or repeated IDs.
function complete(list) {
  const all = ids(list.tracks);
  return Number(list.trackCount) === all.length && Number(list.missingCount ?? 0) === 0 &&
    all.every(id => /^[1-9]\d*$/.test(id)) && new Set(all).size === all.length;
}

function localEdit({action, list, name, index, tracks}, song) {
  if (action === 'create') return {action:'add', name, tracks:song ? [song] : []};
  const base = {id:list.id, baseName:list.name, baseIds:ids(list.tracks)};
  if (action === 'delete') return {...base, action:'remove'};
  if (action === 'rename') return {...base, action, name};
  if (action === 'add') tracks = [...list.tracks, song];
  if (action === 'remove') tracks = list.tracks.filter((_, i) => i !== index);
  return {...base, action:'tracks', tracks};
}

function cloudEdit({action, list, name, index, tracks}, song, userId) {
  if (action === 'create') return {action, userId, name, ...(song && {trackIds:[String(song.id)]})};
  const base = {action, userId, id:list.id};
  const permission = access(list, userId);
  if (action === 'subscribe' && permission === 'subscribed') return {...base, liked:false};
  if (permission !== 'edit') throw Error('当前账号无法编辑这个歌单');
  if (action === 'rename') return {...base, baseName:list.name, name};
  if (action === 'delete') return {...base, baseName:list.name, ...(complete(list) && {baseIds:ids(list.tracks)})};
  if (action === 'add') return {...base, trackIds:[String(song.id)]};
  if (action === 'remove') return {...base, trackIds:[String(list.tracks[index].id)]};
  if (!complete(list)) throw Error('歌曲未完整载入，无法保存排序');
  return {...base, baseIds:ids(list.tracks), trackIds:ids(tracks)};
}

async function sendCloud(payload) {
  const response = await window.animeBox.music.cloud(payload);
  if (!response?.ok) throw Error(response?.message || '云端歌单更新失败');
  return response;
}

function NameForm({cloud, song, list, cancel, submit}) {
  const [value, setValue] = useState(list?.name || '');
  const name = value.trim();
  const hint = cloud ? '云端歌单名称' : '本地歌单名称';
  const invalid = !name || name === list?.name || [...name].length > 40 || /[\x00-\x1f\x7f]/.test(name);
  return <form className="il-col-line il-col-form" onSubmit={e => {
    e.preventDefault();
    if (!invalid) submit(name);
  }}>
    <input autoFocus aria-label={hint} placeholder={hint} maxLength={40}
      value={value} onChange={e => setValue(e.target.value)}/>
    <button type="button" onClick={cancel}>取消</button>
    <button className="il-col-primary" disabled={invalid} type="submit">
      {list ? '保存' : song ? '创建并加入' : '创建'}
    </button>
  </form>;
}

function Confirm({children, action, cancel, submit}) {
  return <div className="il-col-confirm" role="group" aria-label={action}>
    <p>{children}</p>
    <div className="il-col-line">
      <button type="button" onClick={cancel}>取消</button>
      <button type="button" className="il-col-primary" onClick={submit}>{action}</button>
    </div>
  </div>;
}

function Lists({cloud, lists, userId, stale, song, added, navigate, open, save}) {
  const [creating, setCreating] = useState(false);
  const [unsubscribe, setUnsubscribe] = useState(null);
  const available = !cloud || !!userId;
  const creatingLabel = cloud ? '新建私密歌单' : '新建歌单';
  return <>
    <div className="il-col-line il-col-nav">
      <button aria-pressed={!cloud} onClick={() => navigate(false)}><HardDrive/>本地歌单</button>
      <button aria-pressed={cloud} onClick={() => navigate(true)}><Cloud/>云端歌单</button>
      {available && <button className="il-col-new" aria-expanded={creating}
        onClick={() => { setUnsubscribe(null); setCreating(!creating); }}><Plus/>{creatingLabel}</button>}
    </div>
    {creating && <NameForm cloud={cloud} song={song} cancel={() => setCreating(false)}
      submit={name => save({action:'create', name}, () => setCreating(false))}/>}
    {!available ? <p className="il-col-note">
      {stale ? '暂时无法验证账号，请重新登录网易云音乐。' : '登录网易云音乐后可管理云端歌单。'}
    </p> : !lists.length && !creating && <p className="il-col-note">
      {cloud ? '暂无云端歌单' : '暂无本地歌单'}
    </p>}
    {available && lists.map((list, index) => {
      const permission = cloud ? access(list, userId) : 'edit';
      const editable = permission === 'edit' && list.id != null;
      const count = cloud ? list.trackCount : list.tracks.length;
      const included = song && (cloud ? added.includes(String(list.id)) :
        list.tracks.some(t => String(t?.id) === String(song.id)));
      const source = {liked:'我喜欢的音乐', edit:'我创建的', subscribed:'已收藏', read:'只读'}[permission];
      return <div className="il-col-entry" key={list.id ?? 'legacy-' + index}>
        <div className="il-col-line il-col-row">
          <div className="il-col-text">
            <strong title={label(list)}>{label(list)}</strong>
            <span>{cloud && source + ' · '}{count ?? 0} 首</span>
          </div>
          {cloud && <button onClick={() => open({kind:'playlist', id:list.id, name:list.name})}>查看</button>}
          {editable && <button onClick={() => navigate(cloud, list.id)}>编辑</button>}
          {editable && song && <button className="il-col-primary" disabled={included}
            onClick={() => save({action:'add', list})}>{included ? '已加入' : '加入'}</button>}
          {permission === 'subscribed' && !song &&
            <button onClick={() => { setCreating(false); setUnsubscribe(list); }}>取消收藏</button>}
        </div>
        {unsubscribe && unsubscribe.id === list.id && permission === 'subscribed' &&
          <Confirm action="确认取消收藏" cancel={() => setUnsubscribe(null)}
            submit={() => save({action:'subscribe', list:unsubscribe}, () => setUnsubscribe(null))}>
            从云端收藏中移除「{label(list)}」？
          </Confirm>}
      </div>;
    })}
  </>;
}

function SortButtons({index, count, title, move}) {
  const [target, setTarget] = useState(null);
  const to = Number(target) - 1;
  const valid = Number.isInteger(to) && to >= 0 && to < count && to !== index;
  if (target != null) return <form className="il-col-line il-col-position" onSubmit={e => {
    e.preventDefault();
    if (valid) { setTarget(null); move(index, to); }
  }}>
    <input autoFocus type="number" value={target} onChange={e => setTarget(e.target.value)}
      aria-label={'将 ' + title + ' 移到第几首'} placeholder="序号" min={1} max={count}/>
    <button type="submit" disabled={!valid}>移动</button>
    <button type="button" onClick={() => setTarget(null)}>取消</button>
  </form>;
  return <>
    {count > 8 && <button onClick={() => setTarget('')}>移至…</button>}
    <button aria-label={'上移 ' + title} title="上移" disabled={!index}
      onClick={() => move(index, index - 1)}><ArrowUp/></button>
    <button aria-label={'下移 ' + title} title="下移" disabled={index === count - 1}
      onClick={() => move(index, index + 1)}><ArrowDown/></button>
  </>;
}

function Tracks({list, cloud, save, back}) {
  const [editing, setEditing] = useState(null);
  const [page, setPage] = useState(0);
  const destination = useRef(null);
  const sorting = editing?.action === 'reorder';
  const tracks = sorting ? editing.tracks : list.tracks;
  const canSort = !cloud || complete(list);
  const lastPage = Math.max(0, Math.ceil(tracks.length / PAGE_SIZE) - 1);
  const current = Math.min(lastPage, page);
  const start = current * PAGE_SIZE;
  const begin = (action, index) => setEditing({action, index, list, tracks:list.tracks});
  const cancel = () => setEditing(null);
  useLayoutEffect(() => {
    destination.current?.scrollIntoView?.({block:'nearest'});
  }, [tracks]);
  const move = (from, to) => {
    const next = tracks.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    setEditing({...editing, tracks:next, destination:to});
    setPage(Math.floor(to / PAGE_SIZE));
  };
  if (editing && editing.list !== list &&
      (editing.list.name !== list.name || !sameSongs(editing.list.tracks, list.tracks))) {
    return <div role="alert">歌单已在其他窗口更改。<button onClick={cancel}>载入最新歌单</button></div>;
  }
  return <>
    <div className="il-col-line il-col-heading">
      <h3 title={label(list)}>{label(list)}</h3>
      <span>{cloud ? list.trackCount : list.tracks.length} 首</span>
    </div>
    {!canSort && <p className="il-col-note">歌曲列表不完整，暂时无法排序。已载入 {tracks.length} 首。</p>}
    {editing?.action === 'rename' ?
      <NameForm list={editing.list} cloud={cloud} cancel={cancel}
        submit={name => save({...editing, name}, cancel)}/> :
    editing?.action === 'delete' ?
      <Confirm action="确认删除" cancel={cancel} submit={() => save(editing, back)}>
        确定删除{cloud ? '云端' : '本地'}歌单「{label(editing.list)}」？{cloud && '网易云音乐会同步删除这个歌单。'}
      </Confirm> :
    sorting ?
      <div className="il-col-line il-col-toolbar">
        <button onClick={cancel}>取消排序</button>
        <button className="il-col-primary" disabled={!canSort || tracks.every((t,i) => t === editing.list.tracks[i])}
          onClick={() => save(editing, cancel)}>保存排序</button>
      </div> :
      <div className="il-col-line il-col-toolbar">
        <button onClick={() => begin('rename')}>重命名</button>
        <button disabled={!canSort || tracks.length < 2} onClick={() => begin('reorder')}>调整顺序</button>
        <button onClick={() => begin('delete')}>删除歌单</button>
      </div>}
    {!tracks.length && canSort && <p className="il-col-note">歌单里还没有歌曲</p>}
    {tracks.slice(start, start + PAGE_SIZE).map((t, offset) => {
      const index = start + offset;
      const title = t?.title || '未命名歌曲';
      return <div className="il-col-entry" key={canSort && cloud ? t.id : index}
        ref={editing?.destination === index ? destination : null}>
        <div className="il-col-line il-col-row">
          <span className="il-col-index">{index + 1}</span>
          <div className="il-col-text">
            <strong title={title}>{title}</strong>
            {t?.artist && <span title={t.artist}>{t.artist}</span>}
          </div>
          {sorting ? <SortButtons key={index + ':' + t?.id} index={index} count={tracks.length} title={title} move={move}/>
            : <button disabled={!!editing} onClick={() => begin('remove', index)}>移除</button>}
        </div>
        {editing?.action === 'remove' && editing.index === index &&
          <Confirm action="确认移除" cancel={cancel} submit={() => save(editing, cancel)}>
            从{cloud ? '云端' : '本地'}歌单「{label(list)}」中移除「{title}」？
          </Confirm>}
      </div>;
    })}
    {lastPage > 0 && <div className="il-col-line il-col-pages">
      <button disabled={!current || (!!editing && !sorting)} onClick={() => setPage(current - 1)}>上一页</button>
      <span>{current + 1} / {lastPage + 1}</span>
      <button disabled={current === lastPage || (!!editing && !sorting)} onClick={() => setPage(current + 1)}>下一页</button>
    </div>}
  </>;
}

function Editor({cloud, id, lists, userId, save, back}) {
  const [detail, setDetail] = useState(null);
  const [revision, reload] = useState(0);
  const retry = () => { setDetail(null); reload(n => n + 1); };
  const summary = lists.find(row => String(row.id) === String(id));
  const readOnly = cloud && !!summary && access(summary, userId) !== 'edit';
  useEffect(() => {
    if (!cloud || !userId || readOnly) return;
    let live = true;
    async function load() {
      try {
        const result = await window.animeBox.music.neteasePlaylistDetail(id);
        if (!result?.ok || String(result.playlist?.id) !== String(id) || !Array.isArray(result.tracks)) {
          throw Error('歌单读取失败');
        }
        if (live) setDetail({list:{...result.playlist, tracks:result.tracks}});
      } catch (error) {
        if (live) setDetail({error:errorText(error)});
      }
    }
    Promise.resolve().then(() => live && load());
    return () => { live = false; };
  }, [cloud, id, userId, revision, readOnly]);
  const list = cloud ? detail?.list : summary;
  const blocked = readOnly || (cloud && list && access(list, userId) !== 'edit');
  const commit = (change, done) => save(change, () => {
    done();
    if (cloud && change.action !== 'delete') retry();
  });
  return <>
    <button className="il-col-back" onClick={back}><ArrowLeft/>{cloud ? '云端歌单' : '本地歌单'}</button>
    {blocked ? <p className="il-col-note">当前账号无法编辑这个歌单</p> :
      detail?.error ? <div role="alert">{detail.error} <button onClick={retry}>重试</button></div> :
      !list ? <p role="status" className="il-col-note">{cloud ? '正在读取歌单…' : '本地歌单已移除'}</p> :
      <Tracks list={list} cloud={cloud} save={commit} back={back}/>}
  </>;
}

function Session({song, local, online, userId, stale, onLocal, onCloud, open, initialId}) {
  const [{cloud, id}, setPlace] = useState({cloud:!!initialId, id:initialId});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [added, setAdded] = useState([]);
  const active = useRef(false);
  const saving = useRef(false);
  const status = useRef(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (notice?.failed) status.current?.scrollIntoView?.({block:'nearest'});
    if (!notice || notice.failed) return;
    const timer = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  const navigate = (cloud, id) => {
    setNotice(null);
    setPlace({cloud, id});
  };
  const save = async (change, done) => {
    if (saving.current || (cloud && !userId)) return;
    saving.current = true;
    setBusy(true);
    setNotice(null);
    const {action, list} = change;
    let text = messages[action], failed = false;
    try {
      if (cloud) {
        const result = await sendCloud(cloudEdit(change, song, userId));
        if (!active.current) return;
        if (action === 'create' && !song && result.privacyWarning) {
          failed = true;
          text = '歌单已创建。' + (result.reason || '请在网易云核实私密状态');
        }
        // The main process owns both writes, even if the renderer goes away.
        if (action === 'create' && song) {
          if (result.addFailed || !result.id) {
            failed = true;
            text = '歌单已创建，歌曲未加入。' + (result.reason || '请刷新歌单');
          } else {
            setAdded(prev => [...prev, String(result.id)]);
            text = '歌单已创建，歌曲已加入';
          }
        }
        if (action === 'add') setAdded(prev => [...prev, String(list.id)]);
        if (action === 'remove' && song && String(list.tracks[change.index].id) === String(song.id)) {
          setAdded(prev => prev.filter(value => value !== String(list.id)));
        }
      } else {
        const rows = await window.animeBox.music.editPlaylist(localEdit(change, song));
        if (!Array.isArray(rows)) throw Error('本地歌单更新失败');
        onLocal(rows);
        if (action === 'create' && song) text = '歌单已创建，歌曲已加入';
      }
      if (!active.current) return;
      done?.();
      if (cloud) {
        try { await onCloud({action,id:list?.id}); }
        catch { text += '。云端列表刷新失败，请重新加载'; failed = true; }
      }
      setNotice({text, failed});
    } catch (error) {
      setNotice({text:errorText(error), failed:true});
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const lists = cloud ? online : local;
  return <fieldset className="il-collections" disabled={busy} aria-busy={busy}>
    {song && id == null && <div className="il-col-line il-col-target">
      <span>加入歌单</span><strong title={song.title}>{song.title}</strong>
    </div>}
    {busy && <p className="il-col-status" role="status">正在保存…</p>}
    {notice && <p ref={status} className="il-col-status" role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
    {id != null && (!cloud || userId)
      ? <Editor cloud={cloud} id={id} lists={lists} userId={userId} save={save} back={() => navigate(cloud)}/>
      : <Lists key={String(cloud)} cloud={cloud} lists={lists} userId={userId} stale={stale}
        song={song} added={added} navigate={navigate} open={open} save={save}/>}
  </fieldset>;
}

export default function Collections({track, local = [], online = [], account, onLocal, onCloud, open, initialId}) {
  const userId = account?.loggedIn && !account.stale && account.profile?.userId || '';
  const song = track?.raw || track;
  // Account changes invalidate pending detail reads, confirmation prompts and edits.
  return <Session key={JSON.stringify([userId, initialId, song?.id])} song={song}
    local={local.map(row => Array.isArray(row.tracks) ? row : {...row, tracks:[]})}
    online={online} userId={userId} stale={account?.stale} onLocal={onLocal} onCloud={onCloud}
    open={open} initialId={initialId}/>;
}
