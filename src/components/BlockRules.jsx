import React, { useState } from 'react';
import { X, Plus } from 'lucide-react';

const labels = {
  network: '广告请求', popup: '弹窗拦截', redirect: '广告跳转',
  download: '诱导下载', 'm3u8-ad': '流内贴片',
};

export default function BlockRules({ stats, settings, onUpdateSettings, onClearStats }) {
  const [draft, change] = useState('');
  const domains = settings.customBlockDomains || [];
  const recent = stats.recentBlocked || [];
  const cleaned = draft.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  const valid = !!cleaned && !domains.includes(cleaned);
  return <>
    <h3>自定义屏蔽域名</h3>
    <form className="il-pref-row" onSubmit={e => {
      e.preventDefault();
      if (!valid) return;
      onUpdateSettings({ customBlockDomains:[cleaned,...domains] });
      change('');
    }}>
      <input aria-label="屏蔽域名" value={draft} onChange={e => change(e.target.value)} placeholder="ad.example.com"/>
      <button type="submit" disabled={!valid} aria-label="添加域名"><Plus size={18}/></button>
    </form>
    {domains.map(domain => <div key={domain} className="il-pref-row">
      <span>{domain}</span>
      <button aria-label={'移除 ' + domain}
        onClick={() => onUpdateSettings({customBlockDomains:domains.filter(v => v !== domain)})}><X size={16}/></button>
    </div>)}
    <h3>拦截记录{stats.blockedCount > 0 && ' · ' + stats.blockedCount}
      {recent.length > 0 && <button onClick={onClearStats}>清空记录</button>}
    </h3>
    {recent.map(item => <div key={item.id} className="il-rule-log">
      <span>{labels[item.category] || item.category}</span>
      <span title={item.url}>{item.url}</span>
      <span>{item.reason}</span>
    </div>)}
    {!recent.length && <p>暂无拦截记录</p>}
  </>;
}
