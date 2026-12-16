import RuleUpdates from './RuleUpdates.jsx';
import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Plus,
  RotateCcw,
  Trash2,
  Edit3,
  Loader2,
  XCircle,
  ArrowDownWideNarrow,
} from 'lucide-react';

export default function SourcesView({
  sources,
  settings,
  onRulesChanged,
  onUpdateSettings,
  onSaveSources,
  onUpdateBaseUrl,
  onResetDefaults,
  onInstallKazumiRule,
}) {
  const [catFilter, setCatFilter] = useState('all');
  const [probeMap, setProbeMap] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [domainDraft, setDomainDraft] = useState('');
  const [domainError, setDomainError] = useState('');

  const [importOpen, setImportOpen] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [importMsg, setImportMsg] = useState('');

  const [repoOpen, setRepoOpen] = useState(false);
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoList, setRepoList] = useState([]);
  const [installingName, setInstallingName] = useState('');

  const handleToggle = (id) => {
    const next = sources.map((s) =>
      s.id === id ? { ...s, enabled: s.enabled === false } : s
    );
    onSaveSources(next);
  };

  const handleDelete = (id) => {
    onSaveSources(sources.filter((s) => s.id !== id));
  };

  const handleProbe = async (src) => {
    setProbeMap((p) => ({ ...p, [src.id]: { loading: true } }));
    try {
      const res = await window.animeBox.sources.probe(src.id);
      setProbeMap((p) => ({ ...p, [src.id]: { loading: false, ...res } }));
    } catch (err) {
      setProbeMap((p) => ({
        ...p,
        [src.id]: { loading: false, ok: false, message: err.message },
      }));
    }
  };

  const handleProbeAll = async () => {
    for (const src of sources) {
      handleProbe(src);
    }
  };

  const handleSortByHealth = () => {
    const scored = [...sources].sort((a, b) => {
      const pa = probeMap[a.id];
      const pb = probeMap[b.id];
      const aRank = pa ? (pa.ok ? pa.latencyMs || 1 : 999999) : 500000;
      const bRank = pb ? (pb.ok ? pb.latencyMs || 1 : 999999) : 500000;
      return aRank - bRank;
    });
    const reindexed = scored.map((s, idx) => ({ ...s, priority: idx + 1 }));
    onSaveSources(reindexed);
  };

  const handleSaveDomain = async (srcId) => {
    try {
      await onUpdateBaseUrl(srcId, domainDraft.trim());
      setEditingId(null);
      setDomainDraft('');
      setDomainError('');
      setProbeMap(prev => ({ ...prev, [srcId]: undefined }));
    } catch {
      setDomainError('无法保存，请检查域名格式和写入权限');
    }
  };

  const handleImportJson = () => {
    setImportMsg('');
    try {
      const parsed = JSON.parse(jsonInput);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const next = [...sources];
      let count = 0;
      for (const rule of items) {
        if (!rule || (!rule.name && !rule.id) || !rule.baseURL) continue;
        const id = rule.id || rule.name;
        const normalized = {
          id,
          title: rule.title || rule.name,
          tag: '自定义导入',
          description: `导入规则 v${rule.version || '1.0'}`,
          releasePage: rule.baseURL,
          enabled: true,
          priority: 50 + next.length,
          ...rule,
        };
        const idx = next.findIndex((s) => s.id === id || s.name === rule.name);
        if (idx >= 0) next[idx] = normalized;
        else next.push(normalized);
        count += 1;
      }
      if (count === 0) {
        setImportMsg('未识别到有效的 Kazumi 规则字段（需包含 name 与 baseURL）');
        return;
      }
      onSaveSources(next);
      setJsonInput('');
      setImportOpen(false);
    } catch (err) {
      setImportMsg(`JSON 解析失败: ${err.message}`);
    }
  };

  const handleOpenRepo = async () => {
    setRepoOpen((v) => !v);
    if (repoList.length > 0 || repoLoading) return;
    setRepoLoading(true);
    try {
      const list = await window.animeBox.sources.kazumiIndex();
      setRepoList(Array.isArray(list) ? list : []);
    } catch (err) {
      setImportMsg(`拉取在线规则库失败: ${err.message}`);
    } finally {
      setRepoLoading(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            <Globe className="w-5 h-5 text-zinc-300" />
            片源工坊与域名热管理
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleProbeAll}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            全部测速
          </button>
          <button
            onClick={handleSortByHealth}
            disabled={Object.keys(probeMap).length === 0}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
            title="先点「全部测速」后，一键把响应快的可用源排在最前面"
          >
            <ArrowDownWideNarrow className="w-3.5 h-3.5 text-zinc-300" />
            按测速排序
          </button>
          <button
            onClick={handleOpenRepo}
            className="h-9 px-3.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            从 KazumiRules 仓库安装
          </button>
          <button
            onClick={() => setImportOpen((v) => !v)}
            className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            导入 JSON
          </button>
          <button
            onClick={onResetDefaults}
            className="h-9 px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-xs text-zinc-400 hover:text-zinc-200 flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复内置源
          </button>
        </div>
      </div>

      <RuleUpdates
        sources={sources}
        autoCheck={settings?.checkVideoRules === true}
        onAutoCheck={enabled => onUpdateSettings({ checkVideoRules: enabled })}
        onChanged={next => {
          setProbeMap({});
          setEditingId(null);
          onRulesChanged(next);
        }}
      />

      {/* KazumiRules Online Browser */}
      {repoOpen && (
        <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-white">
              Predidit / KazumiRules 在线规则仓库
            </div>
            {repoLoading && <Loader2 className="w-4 h-4 animate-spin text-zinc-300" />}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {repoList.map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.07]"
              >
                <div>
                  <div className="text-xs font-semibold text-white">{item.name}</div>
                  <div className="text-[11px] text-zinc-500">版本 v{item.version}</div>
                </div>
                <button
                  disabled={installingName === item.name}
                  onClick={async () => {
                    setInstallingName(item.name);
                    try {
                      await onInstallKazumiRule(item.name);
                    } finally {
                      setInstallingName('');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {installingName === item.name ? '安装中...' : '安装/更新'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* JSON Import */}
      {importOpen && (
        <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-5 space-y-3">
          <div className="text-sm font-semibold text-white">粘贴 Kazumi 规则 JSON（支持单个对象或数组）</div>
          <textarea
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            rows={6}
            placeholder='{"name":"mySource","baseURL":"https://example.com","searchURL":"...","searchList":"..."}'
            className="w-full rounded-xl bg-[#07080c] border border-white/[0.08] p-3 text-xs font-mono text-zinc-200 focus:outline-none focus:border-white/25"
          />
          {importMsg && <div className="text-xs text-rose-400">{importMsg}</div>}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setImportOpen(false)}
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-xs text-zinc-300 cursor-pointer"
            >
              取消
            </button>
            <button
              onClick={handleImportJson}
              className="px-4 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              确认导入
            </button>
          </div>
        </div>
      )}

      {/* Category Filter - Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
        {[
          { id: 'all', label: `全部 (${sources.length})` },
          { id: 'anime', label: `动漫番剧 (${sources.filter((s) => (s.category || 'anime') === 'anime').length})` },
          { id: 'movie', label: `电影剧集 (${sources.filter((s) => s.category === 'movie').length})` },
        ].map((c) => (
          <button
            key={c.id}
            onClick={() => setCatFilter(c.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              catFilter === c.id
                ? 'bg-white/[0.12] text-white'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* Source Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sources
          .filter((s) => catFilter === 'all' || (s.category || 'anime') === catFilter)
          .map((src) => {
            const probe = probeMap[src.id];
            const enabled = src.enabled !== false;
            const isEditing = editingId === src.id;

            return (
              <div
                key={src.id}
                className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                  enabled
                    ? 'border-white/[0.08] bg-[#111218]/90 hover:border-white/[0.14]'
                    : 'border-white/[0.04] bg-[#111218]/40 opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{src.title || src.name}</span>
                      {src.version && <span className="text-xs text-zinc-500">v{src.version}</span>}
                      {src.tag && (
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.08] text-[10px] text-zinc-300">
                          {src.tag}
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[10px] text-zinc-400 uppercase font-mono">
                        {src.searchMode === 'api' ? 'API' : 'XPath'}
                      </span>
                    </div>
                  </div>

                  {/* Toggle Switch */}
                  <button
                    onClick={() => handleToggle(src.id)}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                      enabled ? 'bg-emerald-500' : 'bg-white/[0.14]'
                    }`}
                    title={enabled ? '点击禁用此源' : '点击启用此源'}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {isEditing && domainError && <p className="text-xs text-amber-300">{domainError}</p>}
                {/* Base URL / Hot Replace */}
                {isEditing ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={domainDraft}
                      onChange={(e) => setDomainDraft(e.target.value)}
                      placeholder="https://新域名/"
                      className="flex-1 h-8 px-3 rounded-lg bg-[#07080c] border border-white/25 text-xs text-white focus:outline-none"
                    />
                    <button
                      onClick={() => handleSaveDomain(src.id)}
                      className="px-3 h-8 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
                    >
                      保存
                    </button>
                    <button
                      onClick={() => setEditingId(null)}
                      className="px-2.5 h-8 rounded-lg bg-white/[0.07] text-xs text-zinc-300 cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#07080c]/70 border border-white/[0.06] text-xs">
                    <span className="text-zinc-400 truncate font-mono">{src.baseURL}</span>
                    <button
                      onClick={() => {
                        setDomainError('');
                        setEditingId(src.id);
                        setDomainDraft(src.baseURL || '');
                      }}
                      className="inline-flex items-center gap-1 text-zinc-200 hover:text-white shrink-0 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      改域名
                    </button>
                  </div>
                )}

                {/* Actions & Probe Status */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5 text-xs min-w-0">
                    {probe?.loading ? (
                      <span className="inline-flex items-center gap-1 text-zinc-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        测速中...
                      </span>
                    ) : probe ? (
                      probe.ok ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {probe.message}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-400 truncate">
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{probe.message}</span>
                        </span>
                      )
                    ) : (
                      <span className="text-zinc-600 font-mono text-[11px]">v{src.version || '1.0'}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => handleProbe(src)}
                      className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.06] text-xs text-zinc-200 cursor-pointer transition-colors"
                    >
                      测速
                    </button>
                    {src.releasePage && (
                      <button
                        onClick={() =>
                          window.animeBox.browser.openSiteWindow(
                            src.releasePage,
                            `${src.title || src.name} - 发布页/入口`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.06] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        title="打开官方发布页或原站（去广告窗口）"
                      >
                        <ExternalLink className="w-3 h-3" />
                        原站/发布页
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(src.id)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-colors"
                      title="删除此源"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}
