import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, FolderOpen, RotateCcw } from 'lucide-react';
import { version } from '../../package.json';

const when = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const describe = point => (point.kind === 'before' ? '恢复前' : '自动备份') + ' · ' + when.format(point.createdAt);
const size = bytes => bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB';
const errorText = error => error?.message?.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || '操作失败，请重试';

function differences(row) {
  return [row.added && '新增 ' + row.added, row.changed && '更新 ' + row.changed, row.removed && '移除 ' + row.removed]
    .filter(Boolean).join(' · ') || '恢复排列与默认值';
}

export default function DataPreferences({ settings, onUpdate, onBackupImported }) {
  const api = window.animeBox.backup;
  const [status, setStatus] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const heading = useRef(null);

  useEffect(() => {
    let active = true;
    api.status().then(data => { if (active) setStatus(data); })
      .catch(error => { if (active) setMessage(errorText(error)); });
    return () => { active = false; };
  }, [api]);

  useEffect(() => {
    if (preview || message) heading.current?.focus();
  }, [preview, message]);

  async function run(action, id) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'directory') {
        const updated = await window.animeBox.downloads.chooseDir();
        if (updated?.downloadDir) await onUpdate({ downloadDir: updated.downloadDir });
      } else if (action === 'diagnostics') {
        const result = await window.animeBox.settings.diagnostics();
        if (result.ok) setMessage('已导出本机诊断');
      } else if (action === 'automatic') {
        setStatus(await api.automatic(!status.enabled));
      } else if (action === 'export') {
        const result = await api.export();
        if (result.ok) setMessage('已导出到 ' + result.filePath);
      } else if (action === 'preview') {
        const result = await api.import(id);
        if (result.ok) setPreview(result);
      } else if (action === 'restore') {
        const result = await api.restore(preview.token);
        setPreview(null);
        if (result.ok) {
          setMessage(result.warning || '已恢复，原数据已保留在本地还原点');
          await onBackupImported?.();
          setStatus(await api.status());
        }
      }
    } catch (error) {
      setPreview(null);
      setMessage(errorText(error));
    } finally { setBusy(false); }
  }

  if (preview) {
    const name = preview.fileName || describe(preview);
    return <>
      <h3 tabIndex={-1} ref={heading}>恢复预览
        <button disabled={busy} onClick={() => setPreview(null)}>返回</button>
      </h3>
      <div className="il-pref-row"><span title={name}>{name}</span><span>校验通过</span></div>
      {preview.rows.map(row => <div key={row.key} className="il-pref-row flex-wrap">
        <strong>{row.label}</strong>
        <span className="tabular-nums">{row.before} → {row.after}</span>
        <span className="ml-auto">{differences(row)}</span>
      </div>)}
      {preview.skipped.length > 0 && <div className="mt-4">已保留含登录信息的本机数据（{preview.skipped.join('、')}）</div>}
      {preview.rows.length ? <div className="mt-6 flex flex-wrap gap-4 items-center justify-between">
        <span>覆盖前会创建本地还原点</span>
        <div className="flex gap-3">
          <button disabled={busy} className="px-3 py-2" onClick={() => setPreview(null)}>取消</button>
          <button disabled={busy} className="bg-[var(--ink)] text-[var(--sheet)] px-4 py-2"
            onClick={() => run('restore')}>{busy ? '正在恢复' : '确认覆盖并恢复'}</button>
        </div>
      </div> : <div className="mt-5" role="status">没有需要恢复的差异</div>}
    </>;
  }

  return <>
    <h3>离线缓存</h3>
    <button disabled={busy} className="il-pref-row" onClick={() => run('directory')}>
      <span title={settings.downloadDir}>{settings.downloadDir || '默认下载目录'}</span>
      <FolderOpen size={16}/>更改
    </button>
    <h3 tabIndex={-1} ref={heading}>备份与恢复</h3>
    {message && <div role="status" className="my-3 break-all">{message}</div>}
    {status?.warning && <div role="alert" className="my-3 break-all">{status.warning}</div>}
    <div className="il-pref-row">
      <span>每日自动备份</span>
      {status && <span>本机最多保留 {status.limits.daily} 份</span>}
      <button role="switch" aria-checked={!!status?.enabled} aria-label="每日自动备份"
        disabled={busy || !status} className="il-toggle" onClick={() => run('automatic')}><i/></button>
    </div>
    <button disabled={busy} className="il-pref-row" onClick={() => run('export')}>
      <span>导出备份</span><ArrowUpRight size={18}/>
    </button>
    <button disabled={busy} className="il-pref-row" onClick={() => run('preview')}>
      <span>从备份文件恢复</span><ArrowUpRight size={18}/>
    </button>
    {!!status?.points.length && <>
      <h3>本地还原点
        <span className="text-sm font-normal tabular-nums">
          {size(status.points.reduce((bytes, point) => bytes + point.bytes, 0))} / {size(status.limits.total)}
        </span>
      </h3>
      {status.points.map(point => <button key={point.id} className="il-pref-row" disabled={busy}
        onClick={() => run('preview', point.id)}>
        <span>{describe(point)}</span><span>{size(point.bytes)}</span><RotateCcw size={16}/>
      </button>)}
    </>}
    <h3>Interlude {version}</h3>
    <button disabled={busy} className="il-pref-row" onClick={() => run('diagnostics')}>
      <span>导出本机诊断</span><ArrowUpRight size={18}/>
    </button>
  </>;
}
