import React, { useState } from 'react';
import { ShieldCheck, Trash2, Plus, X, Ban } from 'lucide-react';

const CATEGORY_LABEL = {
  network: '广告请求',
  popup: '弹窗拦截',
  redirect: '广告跳转',
  download: '诱导下载',
  'm3u8-ad': '流内贴片',
};

export default function AdBlockModal({
  open,
  stats,
  settings,
  onUpdateSettings,
  onClearStats,
  onClose,
}) {
  const [domainInput, setDomainInput] = useState('');

  if (!open) return null;

  const customDomains = settings?.customBlockDomains || [];
  const recent = stats?.recentBlocked || [];

  const handleAddDomain = (e) => {
    e.preventDefault();
    const cleaned = domainInput.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!cleaned || customDomains.includes(cleaned)) return;
    onUpdateSettings({ customBlockDomains: [cleaned, ...customDomains] });
    setDomainInput('');
  };

  const handleRemoveDomain = (dom) => {
    onUpdateSettings({
      customBlockDomains: customDomains.filter((d) => d !== dom),
    });
  };

  return (
    <div
      className="anim-backdrop fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal w-full max-w-2xl rounded-3xl border border-white/[0.12] bg-[#111218] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">纯净追番拦截中心</h2>
              <p className="text-[11px] text-zinc-400">
                已拦截 {stats?.blockedCount || 0} 次广告脚本、弹窗、诱导下载与暂停遮罩
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Custom Blocklist */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-zinc-300">自定义屏蔽域名（即加即生效）</div>
            <form onSubmit={handleAddDomain} className="flex gap-2">
              <input
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder="输入要额外拉黑的广告域名，如 ad.example.com"
                className="flex-1 h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.09] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />
              <button
                type="submit"
                className="px-3.5 h-9 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                添加
              </button>
            </form>
            {customDomains.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {customDomains.map((dom) => (
                  <span
                    key={dom}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-xs text-zinc-200"
                  >
                    <Ban className="w-3 h-3 text-rose-400" />
                    {dom}
                    <button
                      onClick={() => handleRemoveDomain(dom)}
                      className="text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Recent Logs */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-300">
                最近拦截日志（最多保留 80 条）
              </span>
              {recent.length > 0 && (
                <button
                  onClick={onClearStats}
                  className="text-xs text-rose-300 hover:text-rose-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  清空记录
                </button>
              )}
            </div>

            {recent.length > 0 ? (
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {recent.map((item) => (
                  <div
                    key={item.id}
                    className="px-3 py-2 rounded-xl bg-[#07080c]/75 border border-white/[0.06] flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/20 text-emerald-300 text-[10px] shrink-0">
                        {CATEGORY_LABEL[item.category] || item.category}
                      </span>
                      <span className="text-zinc-200 font-mono truncate">{item.url}</span>
                    </div>
                    <span className="text-[11px] text-zinc-500 shrink-0">{item.reason}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-8 text-center text-xs text-zinc-500">
                暂无拦截记录。开启嗅探播放或内置原站浏览时，所有广告脚本、弹窗和暂停遮罩都会自动记录在这里。
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
