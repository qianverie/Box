import React, { useState } from 'react';
import {
  X,
  ShieldCheck,
  Zap,
  PlayCircle,
  Film,
  Download,
  Upload,
  FolderOpen,
  SlidersHorizontal,
  Sparkles,
  AppWindow,
  EyeOff,
} from 'lucide-react';

function Toggle({ active, accentClass = 'bg-emerald-500', onClick }) {
  return (
    <button
      onClick={onClick}
      className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
        active ? accentClass : 'bg-white/[0.14]'
      }`}
    >
      <div
        className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
          active ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export default function SettingsModal({
  open,
  settings,
  blockedCount,
  onUpdate,
  onBackupImported,
  onOpenSourceManager,
  onClose,
}) {
  const [backupMsg, setBackupMsg] = useState('');
  if (!open) return null;

  return (
    <div
      className="anim-backdrop fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal w-full max-w-lg rounded-3xl border border-white/[0.12] bg-[#111218] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-zinc-200">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <h2 className="text-base font-bold text-white tracking-tight">播放器与追番盒子设置</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm overflow-y-auto flex-1">
          {/* AdBlocker */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                全链路去广告、防弹窗与暂停遮罩清理
              </div>
              <div className="text-xs text-zinc-400">
                拦截广告域名、禁止弹窗跳转、清理悬浮/暂停广告（已拦截 {blockedCount} 次）
              </div>
            </div>
            <Toggle
              active={settings.adBlockEnabled}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ adBlockEnabled: !settings.adBlockEnabled })}
            />
          </div>

          {/* M3U8 Spliced Ad Filter */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-zinc-300" />
                智能剔除 M3U8 流内贴片广告
              </div>
              <div className="text-xs text-zinc-400">
                自动识别并跳过部分资源站在视频流中通过 Discontinuity 硬插的短时广告切片
              </div>
            </div>
            <Toggle
              active={settings.filterM3u8Ads !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ filterM3u8Ads: settings.filterM3u8Ads === false })}
            />
          </div>

          {/* Stream Proxy */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-zinc-300" />
                本地流媒体防盗链代理
              </div>
              <div className="text-xs text-zinc-400">
                自动补全 Referer 与 CORS 头，解决第三方 CDN 403 无法播放问题
              </div>
            </div>
            <Toggle
              active={settings.useStreamProxy}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ useStreamProxy: !settings.useStreamProxy })}
            />
          </div>

          {/* Auto Best Source */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                自动优选最快可用视频源
              </div>
              <div className="text-xs text-zinc-400">
                打开作品时自动测活并优先切到直连高清源；播放出错时自动换线/换源
              </div>
            </div>
            <Toggle
              active={settings.autoSelectBestSource !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ autoSelectBestSource: settings.autoSelectBestSource === false })}
            />
          </div>

          {/* Auto Next */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <PlayCircle className="w-4 h-4 text-zinc-300" />
                播完自动连播下一集
              </div>
              <div className="text-xs text-zinc-400">当前集结束或到达跳过片尾阈值时自动切下一集</div>
            </div>
            <Toggle
              active={settings.autoPlayNext}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ autoPlayNext: !settings.autoPlayNext })}
            />
          </div>

          {/* Movie/TV Sources */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-zinc-300" />
                启用电影 / 电视剧 / 综艺源
              </div>
              <div className="text-xs text-zinc-400">聚合搜索 iKun、光速、量子、非凡、电影天堂等影视接口</div>
            </div>
            <Toggle
              active={settings.enableMovieSources !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ enableMovieSources: settings.enableMovieSources === false })}
            />
          </div>

          {/* Welcome Hub on Startup */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-zinc-300" />
                每次启动首先打开欢迎中枢页
              </div>
              <div className="text-xs text-zinc-400">
                展示用时统计、继续上次观看/阅读、今日新番与网易云同步；随时点击左上角 ✦ 也可返回欢迎页
              </div>
            </div>
            <Toggle
              active={settings.showWelcomeOnStartup !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ showWelcomeOnStartup: settings.showWelcomeOnStartup === false })}
            />
          </div>

          {/* Minimize to Tray */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <AppWindow className="w-4 h-4 text-zinc-300" />
                关闭窗口时最小化到系统托盘
              </div>
              <div className="text-xs text-zinc-400">
                点击右上角关闭按钮后隐藏至右下角托盘并暂停播放；从托盘右键菜单可随时恢复或彻底退出
              </div>
            </div>
            <Toggle
              active={settings.minimizeToTray !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ minimizeToTray: settings.minimizeToTray === false })}
            />
          </div>

          {/* Boss Key */}
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="font-medium text-white flex items-center gap-2">
                <EyeOff className="w-4 h-4 text-zinc-300" />
                全局老板键快速隐藏 (Ctrl+Shift+H)
              </div>
              <div className="text-xs text-zinc-400">
                任意窗口按下快捷键瞬间静音、暂停音视频并隐藏主界面至托盘
              </div>
            </div>
            <Toggle
              active={settings.bossKeyEnabled !== false}
              accentClass="bg-emerald-500"
              onClick={() => onUpdate({ bossKeyEnabled: settings.bossKeyEnabled === false })}
            />
          </div>

          {/* Numeric configs */}
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-white/[0.08]">
            <label className="space-y-1">
              <span className="text-xs text-zinc-400">默认倍速</span>
              <select
                value={settings.defaultSpeed}
                onChange={(e) => onUpdate({ defaultSpeed: Number(e.target.value) })}
                className="w-full h-9 px-2.5 rounded-xl bg-white/[0.05] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-white/25"
              >
                {[0.75, 1.0, 1.25, 1.5, 2.0].map((s) => (
                  <option key={s} value={s} className="bg-[#111218]">
                    {s}x
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-xs text-zinc-400">跳过片头 (秒)</span>
              <input
                type="number"
                min={0}
                max={300}
                value={settings.skipIntroSec}
                onChange={(e) => onUpdate({ skipIntroSec: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full h-9 px-3 rounded-xl bg-white/[0.05] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-white/25"
              />
            </label>

            <label className="space-y-1">
              <span className="text-xs text-zinc-400">跳过片尾 (秒)</span>
              <input
                type="number"
                min={0}
                max={300}
                value={settings.skipOutroSec}
                onChange={(e) => onUpdate({ skipOutroSec: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full h-9 px-3 rounded-xl bg-white/[0.05] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-white/25"
              />
            </label>
          </div>

          {/* Hidden Advanced Source Manager */}
          {onOpenSourceManager && (
            <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">进阶 · 源工坊与规则管理</span>
                <span className="text-[11px] text-zinc-500">已从顶栏收起，按需进入排查或改域名</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { id: 'video', label: '影视片源' },
                  { id: 'comic', label: '漫画漫源' },
                  { id: 'novel', label: '小说书源' },
                  { id: 'music', label: '音乐音源' },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => onOpenSourceManager(item.id)}
                    className="h-8 px-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs text-zinc-200 hover:text-white cursor-pointer transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Download dir & Backup */}
          <div className="pt-3 border-t border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200">离线缓存目录</div>
                <div className="text-[11px] text-zinc-500 font-mono truncate">{settings.downloadDir}</div>
              </div>
              <button
                onClick={async () => {
                  const updated = await window.animeBox.downloads.chooseDir();
                  if (updated) onUpdate(updated);
                }}
                className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                更改
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">数据迁移与备份（含收藏/历史/片源/偏好）</span>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    const res = await window.animeBox.backup.export();
                    if (res?.ok) setBackupMsg(`已导出到：${res.filePath}`);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出备份
                </button>
                <button
                  onClick={async () => {
                    try {
                      const res = await window.animeBox.backup.import();
                      if (res?.ok) {
                        setBackupMsg('备份已成功导入恢复！');
                        onBackupImported?.();
                      }
                    } catch (err) {
                      setBackupMsg(`导入失败：${err.message}`);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  导入恢复
                </button>
              </div>
            </div>
            {backupMsg && <div className="text-[11px] text-emerald-300 truncate">{backupMsg}</div>}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-white/[0.02] border-t border-white/[0.08] flex justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer transition-colors"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
