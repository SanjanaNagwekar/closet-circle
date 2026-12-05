'use client';

import { useEffect, useRef } from 'react';

export interface TabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  // "segmented" for filters inside a panel; "underline" for page sections.
  variant?: 'segmented' | 'underline';
}

export default function Tabs<T extends string>({ items, value, onChange, label, variant = 'segmented' }: TabsProps<T>) {
  const rowRef = useRef<HTMLDivElement>(null);

  // On narrow screens the row scrolls sideways; keep the selected tab visible.
  useEffect(() => {
    const row = rowRef.current;
    const active = row?.querySelector<HTMLElement>('.is-active');
    if (!row || !active || row.scrollWidth <= row.clientWidth) return;
    const left = active.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - 16), behavior: 'smooth' });
    }
  }, [value]);

  return (
    <div aria-label={label} className={`ui-tabs ui-tabs--${variant}`} ref={rowRef} role="group">
      {items.map((item) => (
        <button
          aria-pressed={item.value === value}
          className={`ui-tabs__tab${item.value === value ? ' is-active' : ''}`}
          key={item.value}
          onClick={() => onChange(item.value)}
          type="button"
        >
          {item.label}
          {item.count !== undefined ? <span className="ui-tabs__count">{item.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
