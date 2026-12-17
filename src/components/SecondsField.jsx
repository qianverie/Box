import React from 'react';
import { Minus, Plus } from 'lucide-react';

export default function SecondsField({ label, value, max, onChange }) {
  const seconds = Number(value) || 0;
  const update = next => onChange(Math.min(max ?? Infinity, Math.max(0, next)));
  const name = label + '（秒）';
  return <span className="il-seconds">
    <button type="button" aria-label={label + '减少一秒'} disabled={seconds <= 0}
      onClick={() => update(seconds - 1)}><Minus size={14}/></button>
    <input type="number" min={0} max={max} step={1} aria-label={name} value={seconds}
      onFocus={event => event.target.select()}
      onChange={event => update(Number(event.target.value))}/>
    <button type="button" aria-label={label + '增加一秒'} disabled={max != null && seconds >= max}
      onClick={() => update(seconds + 1)}><Plus size={14}/></button>
  </span>;
}
