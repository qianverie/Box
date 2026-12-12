import React from 'react';
import {
  Download,
  FolderOpen,
  Trash2,
  XCircle,
  CheckCircle2,
  Loader2,
  AlertTriangle,
} from 'lucide-react';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export default function DownloadsView({
  downloads,
  downloadDir,
  onCancel,
  onRemove,
  onShowInFolder,
  onChooseDir,
}) {
  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Offline Cache</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            <Download className="w-5 h-5 text-zinc-300" />
            离线缓存下载中心
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5 font-mono truncate max-w-2xl">
            缓存目录：{downloadDir || '默认下载目录'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onChooseDir}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
          >
            更改保存目录
          </button>
          <button
            onClick={() => onShowInFolder('')}
            className="h-9 px-4 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            打开缓存文件夹
          </button>
        </div>
      </div>

      {downloads.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center space-y-2">
          <p className="text-sm text-zinc-300 font-medium">暂无离线缓存任务</p>
          <p className="text-xs text-zinc-500">
            进入任意作品播放页点击「缓存本集」，会自动剥离贴片广告并合并保存为本地 MP4/TS 文件。
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {downloads.map((task) => {
            const active = task.status === 'downloading' || task.status === 'resolving';
            return (
              <div
                key={task.id}
                className="rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-white/[0.14] transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white truncate">
                      {task.animeTitle} · {task.episodeName}
                    </span>
                    {task.sourceName && (
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[10px] text-zinc-300">
                        {task.sourceName}
                      </span>
                    )}
                    {task.status === 'completed' ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已完成
                      </span>
                    ) : task.status === 'failed' ? (
                      <span className="inline-flex items-center gap-1 text-xs text-rose-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {task.error || '下载失败'}
                      </span>
                    ) : task.status === 'cancelled' ? (
                      <span className="text-xs text-zinc-500">已取消</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-zinc-200">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-300" />
                        {task.status === 'resolving' ? '正在解析视频流...' : `下载中 ${task.percent}%`}
                      </span>
                    )}
                  </div>

                  {/* Progress bar */}
                  <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        task.status === 'completed'
                          ? 'bg-emerald-500'
                          : task.status === 'failed'
                          ? 'bg-rose-500'
                          : 'bg-white'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(active ? 5 : 0, task.percent || 0))}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span>
                      已下载 {formatBytes(task.downloadedBytes)}
                      {task.totalBytes > 0 ? ` / ${formatBytes(task.totalBytes)}` : ''}
                    </span>
                    <div className="flex items-center gap-3">
                      {active && task.speedBps > 0 && (
                        <span className="text-zinc-200">{formatBytes(task.speedBps)}/s</span>
                      )}
                      {task.filePath && <span className="truncate max-w-md text-zinc-500">{task.filePath}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {active ? (
                    <button
                      onClick={() => onCancel(task.id)}
                      className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/25 text-xs text-amber-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      取消
                    </button>
                  ) : (
                    <>
                      {task.status === 'completed' && task.filePath && (
                        <button
                          onClick={() => onShowInFolder(task.filePath)}
                          className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          定位文件
                        </button>
                      )}
                      <button
                        onClick={() => onRemove(task.id, task.status === 'completed')}
                        className="p-2 rounded-xl text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-colors"
                        title="删除任务（已完成任务将同时清理本地文件）"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
