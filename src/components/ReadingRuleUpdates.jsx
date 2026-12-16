import React, { useEffect, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';

const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 h-8 text-xs font-medium bg-white/[.07] hover:bg-white/[.12] disabled:opacity-50 cursor-pointer disabled:cursor-default';

export default function ReadingRuleUpdates({ domain, sources, onChanged }) {
  const api = window.animeBox[domain];
  const novel = domain === 'novel';
  const [state, setState] = useState({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    let active = true;
    setConfirm(null);
    api.rulesStatus().then(result => {
      if (active) setState(result);
    }).catch(() => { if (active) setError('无法读取本机规则状态'); });
    return () => { active = false; };
  }, [domain, sources]);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    setConfirm(null);
    try {
      if (action === 'open') {
        const result = await api.rulesOpen();
        if (result) setState(result);
      } else {
        const next = action === 'apply' ? await api.rulesApply(state.token) : await api.rulesRollback(confirm);
        onChanged(next);
        setState(await api.rulesStatus());
        setNotice(action === 'apply' ? '已备份并应用，重新搜索或打开作品即可使用新规则。' : '已回退，保留当前开关和排序。');
      }
    } catch (err) {
      setError(err.message.split('Error: ').at(-1) || '操作失败，请重试');
      setState(await api.rulesStatus().catch(() => ({})));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#111218] p-5 text-xs text-zinc-300">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-sm text-white">{novel ? '小说' : '漫画'}规则更新</h2>
        <div className="flex flex-wrap gap-2">
          {state.rollbackToken && <button className={button} disabled={busy}
            onClick={() => setConfirm(state.rollbackToken)}><RotateCcw size={13}/>回退上次更新</button>}
          <button className={button} disabled={busy} onClick={() => run('open')}><Upload size={13}/>本地规则包</button>
        </div>
      </div>
      {state.eligible && <details>
        <summary className="cursor-pointer text-zinc-400">可更新的来源（{state.eligible.length}）</summary>
        <p className="mt-2 leading-relaxed">{novel
          ? '可更新已导入的 Legado 书源。笔趣阁精选、哔哩轻小说只能换域名，全本小说网需随客户端更新。'
          : '可更新已添加的自定义图源。XManhua、漫画人、DM5、拷贝漫画需随客户端更新。'}</p>
        <div className="mt-2 space-y-1 max-h-40 overflow-y-auto select-text">
          {state.eligible.map(s => <div key={s.id} className="break-all">{s.name} · v{s.version} · <code>{s.id}</code></div>)}
        </div>
      </details>}
      {state.protected && <p className="text-amber-200">来源配置或地址归属已变化，已暂停回退以保护本地修改。</p>}
      {confirm && <div className="flex flex-wrap items-center gap-2 text-amber-200">
        恢复上次更新前的规则？涉及 {state.rollbackNames.join('、')}
        <button className={button} onClick={() => run('rollback')}>确认回退</button>
        <button className={button} onClick={() => setConfirm(null)}>取消</button>
      </div>}
      {error && <p role="alert" className="text-amber-300">{error}</p>}
      {notice && <p role="status" className="text-emerald-300">{notice}</p>}
      {!!state.skipped?.length && <p className="text-zinc-400">版本未提升或内容未变，已跳过 {state.skipped.join('、')}</p>}
      {!!state.changes?.length && !confirm && <div className="space-y-3 border-t border-white/10 pt-3">
        <div className="max-h-52 overflow-y-auto space-y-3 select-text">
          {state.changes.map(c => <div key={c.id} className="space-y-1 break-all">
            <p className="text-white">{c.name} · v{c.from} → v{c.to}</p>
            {c.hosts.length > 0 && <p className="text-amber-200">涉及域名 {c.hosts.join('、')}</p>}
            {c.diff.map(d => <p className="font-mono text-zinc-400" key={d.field}>{d.field} · {d.before || '默认'} → {d.after}</p>)}
          </div>)}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={busy} className={button + ' bg-emerald-400/15 text-emerald-200'} onClick={() => run('apply')}>
            备份并应用 {state.changes.length} 项更新
          </button>
          <span className="text-zinc-400">仅保留最近一次规则备份。</span>
        </div>
      </div>}
    </section>
  );
}
