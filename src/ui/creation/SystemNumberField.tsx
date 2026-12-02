import { useState } from 'react';

export function SystemNumberField({ label, value, min = 0, max = Number.MAX_SAFE_INTEGER, change, step = 1 }: {
  label: string; value: number; min?: number; max?: number; change: (value: number) => void; step?: number | 'any';
}) {
  const [editing, setEditing] = useState<string | null>(null);
  function bounded(number: number) {
    const rounded = step === 'any' ? number : Math.round(number / step) * step;
    return Math.min(max, Math.max(min, rounded));
  }
  return <label>{label}<input type="number" aria-label={label} min={min} max={max} step={step}
    inputMode={step === 1 && min >= 0 ? 'numeric' : 'decimal'} value={editing ?? value}
    onChange={({ currentTarget }) => {
      setEditing(currentTarget.value);
      const n = currentTarget.valueAsNumber;
      if (Number.isFinite(n) && n === bounded(n)) change(n);
    }}
    onBlur={({ currentTarget }) => {
      const n = currentTarget.valueAsNumber;
      const next = bounded(Number.isFinite(n) ? n : value);
      if (next !== value) change(next);
      setEditing(null);
    }} /></label>;
}
