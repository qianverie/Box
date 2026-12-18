import React, {useEffect, useRef, useState} from 'react';
import {ArrowLeftRight, Heart, RefreshCw} from 'lucide-react';

const message = error => error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') ||
  '暂时无法核对红心，请稍后重试';
const progress = {preview:'正在核对两端红心…', enable:'正在合并红心…', confirm:'正在同步红心…',
  sync:'正在同步红心…', disable:'正在关闭同步…'};
const PAGE_SIZE = 8;

function Removals({rows}) {
  const [page, change] = useState(0);
  const count = Math.ceil(rows.length / PAGE_SIZE);
  const start = page * PAGE_SIZE;
  return <details>
    <summary>查看将取消的 {rows.length} 首红心</summary>
    <ul aria-label="待取消的红心">
      {rows.slice(start,start + PAGE_SIZE).map(({id,title,side}) => {
        const name = title || '歌曲编号 ' + id;
        return <li key={id}>
          <span>{side === 'local' ? '本机' : '网易云'}</span><span title={name}>{name}</span>
        </li>;
      })}
    </ul>
    {count > 1 && <nav aria-label="待取消歌曲分页">
      <button disabled={!page} onClick={() => change(page - 1)}>上一页</button>
      <output aria-live="polite">{page + 1} / {count}</output>
      <button disabled={page + 1 >= count} onClick={() => change(page + 1)}>下一页</button>
    </nav>}
  </details>;
}

function Changes({plan}) {
  const rows = [
    ['本机',plan.localCount,plan.addLocal,plan.removeLocal],
    ['网易云',plan.cloudCount,plan.addCloud,plan.removeCloud],
  ];
  return <>
    <table>
      <caption>变更预览（首）</caption>
      <thead><tr><th scope="col">位置</th><th scope="col">当前</th><th scope="col">新增</th>
        <th scope="col">取消</th><th scope="col">同步后</th></tr></thead>
      <tbody>{rows.map(([name, count, add, remove]) =>
        <tr key={name}><th scope="row">{name}</th><td>{count}</td><td>{add}</td><td>{remove}</td>
          <td>{count + add - remove}</td></tr>)}</tbody>
    </table>
    {!!plan.excluded && <p>已跳过其他账号或归属不明的歌曲。</p>}
    {plan.warning && <p role="alert">{plan.warning}</p>}
  </>;
}

function AccountHearts({userId, ctx}) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [feedback, report] = useState('');
  const ongoing = useRef(false), ticket = useRef(null), revision = useRef(0);
  const {account} = ctx;
  const merging = busy === 'enable' || data?.enabling;
  const syncing = !!(merging || data?.inProgress || busy === 'confirm' || busy === 'sync');
  const run = async action => {
    if (ongoing.current && action !== 'disable') return;
    const sequence = ++revision.current;
    ongoing.current = true;
    setBusy(action);
    report('');
    try {
      const token = action !== 'disable' && ticket.current;
      // A committed merge belongs to the main process. Unmounting may only
      // release an unused preview, never the ticket that started that merge.
      if (action === 'enable' || action === 'confirm') ticket.current = null;
      const result = await window.animeBox.music.hearts({action,userId,...(token && {token})});
      if (sequence !== revision.current) return;
      ticket.current = result.token || null;
      const interrupted = action === 'disable' && syncing;
      setData(interrupted ? {...result,message:'已停止后续同步。已发出的云端操作可能仍会生效。'} : result);
      if (result.cloudChanged) {
        try { await ctx.refresh?.({action:'like'}); }
        catch { if (sequence === revision.current) report('红心已有变更，请刷新曲库。'); }
      }
    } catch (error) {
      if (sequence !== revision.current) return;
      ticket.current = null;
      setData(previous => previous && {...previous,preview:null});
      report(message(error));
    } finally {
      if (sequence === revision.current) {
        ongoing.current = false;
        setBusy('');
      }
    }
  };
  useEffect(() => {
    run('status');
    const off = window.animeBox.windows?.onEvent?.(({type}) => {
      if (type === 'music-hearts-changed' && !ticket.current) run('status');
    });
    return () => {
      off?.();
      revision.current++;
      ongoing.current = false;
      if (ticket.current) {
        window.animeBox.music.hearts({action:'cancel', userId, token:ticket.current}).catch(() => {});
        ticket.current = null;
      }
    };
  }, [userId]);
  useEffect(() => {
    if (!data?.inProgress) return;
    // A failed preflight can finish without a change event. While this panel
    // observes another instance's job, recheck local status only.
    const timer = setInterval(() => run('status'), 2000);
    return () => clearInterval(timer);
  }, [userId, data?.inProgress]);
  const plan = data?.preview;
  const enabled = data?.enabled;
  const status = merging ? '正在合并红心' : syncing ? '正在同步红心' :
    account.stale ? '待验证' : !data ? '读取中' : data.needsConfirmation ? '待核对' :
    enabled ? '自动同步已开启' : '未开启';
  const removing = plan && plan.removeLocal + plan.removeCloud > 0;
  const withDetails = !!plan?.removals?.length;
  const cancelLabel = !enabled ? '取消' : data.needsConfirmation ? '关闭预览，保持暂停' : '关闭预览，仍自动同步';
  const name = account.profile.nickname || '网易云账号';
  return <section className="il-heart-sync" aria-busy={!!busy || syncing}>
    <header>
      <h3>
        <Heart size={22} fill={enabled ? 'currentColor' : 'none'}/>
        <span title={name}>{name}</span> · {status}
      </h3>
      {enabled && data.lastSync > 0 && <p>上次同步 {new Date(data.lastSync).toLocaleString('zh-CN', {hour12:false})} · 已配对 {data.paired} 首</p>}
    </header>
    <p>{enabled ? '本机与网易云会定期同步新增和取消的红心。' :
      '首次合并只补齐缺少的红心。开启后，两端新增和取消的红心会自动同步。'}
      本地音频文件不参与同步。</p>
    <div className="il-heart-content" data-details={withDetails || undefined}>
      <div className="il-heart-main">
        {plan && <Changes plan={plan}/>}
        {!busy && !syncing && !plan && data?.message && <p role="status">{data.message}</p>}
        {feedback && <p role="alert">{feedback}</p>}
        {syncing && busy !== 'disable'
          ? <p role="status">关闭同步会停止后续操作。已发出的云端请求仍可能生效。</p>
          : busy && <p role="status">{progress[busy] || '正在更新设置…'}</p>}
        <div className="il-heart-actions">
          {syncing ? null : account.stale ? <button className="mp-primary" onClick={ctx.login}>重新登录网易云音乐</button> :
          !data ? !busy && <button className="mp-primary" onClick={() => run('status')}>重试</button> :
          plan ? <>
            <button disabled={!!busy} className="mp-primary" onClick={() => run(enabled ? 'confirm' : 'enable')}>
              {!enabled ? '确认合并并开启' : removing ? '确认取消红心并同步' : plan.mergeOnly ? '确认合并' : '确认同步'}
            </button>
            <button disabled={!!busy} onClick={() => run('cancel')}>{cancelLabel}</button>
          </> : <>
            <button className="mp-primary" disabled={!!busy} onClick={() => run('preview')}>
              <ArrowLeftRight size={17}/>{data.needsConfirmation ? '重新预览' : enabled ? '预览变更' : '预览合并'}
            </button>
            {enabled && !data.paused && <button disabled={!!busy} onClick={() => run('sync')}>
              <RefreshCw size={16}/>立即同步</button>}
          </>}
          {(enabled || syncing) && <button className={syncing ? 'mp-primary' : undefined}
            disabled={busy === 'disable'} onClick={() => run('disable')}>关闭同步</button>}
        </div>
      </div>
      {withDetails && <Removals key={data.token} rows={plan.removals}/>}
    </div>
  </section>;
}

export default function HeartSync({ctx}) {
  const userId = ctx.account?.loggedIn && ctx.account.profile?.userId;
  if (!userId) return <section className="il-heart-sync">
    <h3>同步本机与网易云红心</h3>
    <p>登录后可以先预览两端的差异，确认合并后才会开启同步。</p>
    <div className="il-heart-actions"><button className="mp-primary" onClick={ctx.login}>登录网易云音乐</button></div>
  </section>;
  return <AccountHearts key={String(userId) + ':' + !!ctx.account.stale} ctx={ctx} userId={userId}/>;
}
