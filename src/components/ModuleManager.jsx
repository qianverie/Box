import React, { useState } from 'react';
import { ChevronUp, ChevronDown, Eye, EyeOff, Star, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useModules } from '../modules';

const button = 'inline-flex items-center justify-center p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-500/15 cursor-pointer disabled:opacity-25 disabled:cursor-default';
const row = 'flex items-center gap-2';

export default function ModuleManager({ onLaunch, showWelcome }) {
  const { all, preferred, warning, change, install } = useModules();
  const [expanded, setExpanded] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState('');
  const [help, setHelp] = useState(false);

  async function save(action, id, value) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'install') {
        if (await install()) setMessage('已导入并保持停用，请先检查网址。');
      } else {
        await change({ action, id, value });
        setRemoving('');
      }
    } catch (error) {
      setMessage(error.message.split('Error: ').at(-1));
    } finally { setBusy(false); }
  }

  return <fieldset disabled={busy} className="space-y-4 min-w-0">
    <div>
      <div className="flex items-center justify-between">
        <strong>模块管理</strong>
        <button className={button + ' gap-1 text-xs'} onClick={() => save('reset')}>
          <RotateCcw size={13} />恢复默认布局
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-400">启动页 · {showWelcome ? 'Interlude' : (preferred?.name || 'Interlude')}</p>
    </div>
    {warning && <p role="alert" className="text-xs text-amber-400">{warning}</p>}
    <div className="space-y-2">
      {all.map((m,i) => {
        const Icon = m.icon;
        const active = m.enabled;
        const star = m.defaultPreferred;
        const editing = expanded === m.id;
        return <div key={m.id} data-module={m.id}>
          <div className="il-module-row">
            <button aria-expanded={editing} aria-label={m.name + '选项'} onClick={() => {
              setRemoving('');
              setExpanded(editing ? null : m.id);
            }}>
              <Icon size={17}/><strong>{m.name}</strong>
              {active && m.hidden && <EyeOff size={14} aria-label="已隐藏"/>}
              {star && <Star size={14} aria-label="启动模块" fill="currentColor"/>}
              <ChevronDown size={15}/>
            </button>
            <button role="switch" aria-label={m.name} aria-checked={active} className="il-toggle"
              title={active ? '停用将关闭相关页面并停止播放' : '启用' + m.name}
              onClick={() => save('disabled',m.id,active)}><i/></button>
          </div>
          {editing && <div className="il-module-options">
            <div className={row}>
              <button title={'上移' + m.name} className={button} disabled={!i} onClick={() => save('move',m.id,-1)}><ChevronUp size={16}/></button>
              <button title={'下移' + m.name} className={button} disabled={i === all.length-1} onClick={() => save('move',m.id,1)}><ChevronDown size={16}/></button>
              <button title={(m.hidden ? '显示' : '隐藏') + m.name} className={button} disabled={!active} onClick={() => save('hidden',m.id,!m.hidden)}>
                {m.hidden ? <EyeOff size={16}/> : <Eye size={16}/>}
              </button>
              <button title={(star ? '取消启动模块 ' : '设为启动模块 ') + m.name} aria-pressed={star} className={button} disabled={!active}
                onClick={() => save('preferred',m.id,!star)}>
                <Star size={16} className={star ? 'fill-current' : ''}/>
              </button>
              {m.tabs.length > 1 && <select disabled={!active} aria-label={m.name+'默认页'}
                value={m.landing} onChange={e => save('landing',m.id,e.target.value)}>
                {m.tabs.map(tab => <option key={tab.id} value={tab.id}>默认 · {tab.label}</option>)}
              </select>}
              {m.kind === 'web' && <button title={'移除'+m.name} className={button} onClick={() => setRemoving(m.id)}><Trash2 size={15}/></button>}
              {m.hidden && active && <button onClick={() => onLaunch(m.id,m.landing)}>打开</button>}
            </div>
          {m.kind === 'web' && <p className="break-all text-xs text-zinc-400">{m.url}</p>}
          {removing === m.id && <div className={row + ' text-xs'}>只移除入口，保留站点数据
            <button className={button} onClick={() => setRemoving('')}>取消</button>
            <button className={button} onClick={() => save('remove',m.id)}>确认移除</button>
          </div>}
          </div>}
        </div>;
      })}
    </div>
    <div className={row}>
      <button className={button + ' gap-1'} onClick={() => save('install')}><Plus size={15}/>导入本地网页模块</button>
      <button className={button + ' ml-auto text-xs'} onClick={() => setHelp(!help)}>清单格式</button>
    </div>
    {help && <div className="text-xs text-zinc-400 space-y-2">
      <p>仅支持以下五个字段的 JSON 文件。每个网页模块独立保存站点数据，清单和模块偏好只保存在本机。</p>
      <pre className="p-3 bg-zinc-900 rounded-xl overflow-auto">{JSON.stringify({ schema:'interlude.web/v1', id:'local-example', name:'示例', version:'1.0.0', url:'https://example.org/' },null,2)}</pre>
    </div>}
    {message && <p role="status" className="text-xs text-amber-400 break-all">{message}</p>}
  </fieldset>;
}
