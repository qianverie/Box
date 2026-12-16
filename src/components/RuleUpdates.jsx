import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Upload } from 'lucide-react';

const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 h-8 text-xs font-medium bg-white/[.07] hover:bg-white/[.12] disabled:opacity-50 cursor-pointer disabled:cursor-default';

export default function RuleUpdates({ sources, onChanged, autoCheck, onAutoCheck }) {
  const [state, setState] = useState({});
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirmRollback, setConfirmRollback] = useState(false);
  const api = window.animeBox.rules;

  useEffect(() => {
    let disposed = false;
    api.status().then(result => { if (!disposed) setState(result); }).catch(() => {
      if (!disposed) setError('无法读取本地规则状态');
    });
    return () => { disposed = true; };
  }, [sources]);

  const run = async action => {
    if (busy) return;
    setBusy(action);
    setNotice('');
    setError('');
    setConfirmRollback(false);
    try {
      if (action === 'check' || action === 'open') {
        const result = await api[action]();
        if (!result) return;
        setState(result);
        if (!result.changes.length) setNotice('没有需要更新的内置规则');
      } else {
        const next = action === 'apply' ? await api.apply(state.token) : await api.rollback();
        onChanged(next);
        setState(await api.status());
        setNotice(action === 'apply' ? '已应用新规则，下次搜索或打开作品时生效。' : '已回退上次更新，保留当前开关和排序。');
      }
    } catch (err) {
      setError(err.message.split('Error: ').pop() || '操作失败，请重试');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#111218] p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-semibold text-sm text-white">影视规则更新</h2>
        </div>
        <div className="flex gap-2 flex-wrap">
          {state.canRollback && <button className={button} disabled={!!busy} onClick={() => setConfirmRollback(true)}><RotateCcw size={13}/>回退上次更新</button>}
          <button className={button} disabled={!!busy} onClick={() => run('open')}><Upload size={13}/>本地规则包</button>
          <button className={button + ' bg-emerald-400/15 text-emerald-200'} disabled={!!busy} onClick={() => run('check')}>
            <RefreshCw size={13} className={busy === 'check' ? 'animate-spin' : ''}/>{busy === 'check' ? '检查中…' : '检查规则更新'}
          </button>
        </div>
      </div>
      <label className="flex items-center gap-2 text-zinc-300 cursor-pointer w-fit">
        <input type="checkbox" className="accent-emerald-400" checked={autoCheck} onChange={e => onAutoCheck(e.target.checked)}/>
        每天自动检查 GitHub，确认后再应用
      </label>
      {confirmRollback && <div className="flex gap-3 items-center text-amber-200">
        恢复上一次更新前的规则？
        <button className={button} onClick={() => run('rollback')}>确认回退</button>
        <button className={button} onClick={() => setConfirmRollback(false)}>取消</button>
      </div>}
      {state.checkedAt && <p className="text-zinc-400">最近预览 · {state.origin} · {new Date(state.checkedAt).toLocaleString()}
        {state.skipped?.length > 0 && ' · 已保护本地修改 ' + state.skipped.join('、')}</p>}
      {error && <p role="alert" className="text-amber-300">{error}</p>}
      {notice && <p role="status" className="text-emerald-300">{notice}</p>}
      {!error && state.changes?.length > 0 && <div className="space-y-2 border-t border-white/10 pt-3">
        <div className="max-h-44 overflow-y-auto space-y-2">
          {state.changes.map(c => <div className="flex flex-wrap items-center gap-2" key={c.id}>
            <span className="font-medium text-white">{c.title}</span>
            <span className="text-emerald-300">v{c.from} → v{c.to}</span>
            <span className="text-zinc-400 break-all">{c.oldUrl === c.newUrl ? c.newUrl : c.oldUrl + ' → ' + c.newUrl}</span>
            {c.hosts.length > 0 && <span className="text-amber-200 break-all">新增域名 {c.hosts.join('、')}</span>}
          </div>)}
        </div>
        <button disabled={!!busy} className={button} onClick={() => run('apply')}>备份并应用 {state.changes.length} 项更新</button>
      </div>}
    </section>
  );
}
