import { useModules } from '../modules';
import React from 'react';
import { Film, BookOpen, FileText, Music2 } from 'lucide-react';

export default function CrossMediaBar({ title, currentDomain, onJump }) {
  const registry = useModules();
  const cleanTitle = String(title || '')
    .replace(/第[一二三四五六七八九十\d]+[季部话章卷].*$/g, '')
    .replace(/\s*(Season|Part|OVA|OAD|SP)\s*\d*.*$/i, '')
    .trim();

  if (!cleanTitle) return null;

  const targets = [
    { id: 'video', label: '搜同作动漫/影视', icon: Film },
    { id: 'comic', label: '搜原作漫画', icon: BookOpen },
    { id: 'novel', label: '搜原著小说', icon: FileText },
    { id: 'music', label: '搜主题曲 / OST', icon: Music2 },
  ].filter((t) => t.id !== currentDomain && registry.get(t.id));
  if (!targets.length) return null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#111218]/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs text-zinc-400">
        <strong className="text-zinc-200 truncate">{cleanTitle}</strong>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {targets.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => onJump(t.id, cleanTitle)}
              className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
