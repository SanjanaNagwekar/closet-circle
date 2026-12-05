'use client';

import { useEffect, useId, useRef, useState } from 'react';

import Icon, { type IconName } from './Icon';

export interface MenuAction {
  label: string;
  icon?: IconName;
  tone?: 'default' | 'danger';
  onSelect: () => void;
}

// A "⋯" button that opens a small menu of actions. Keyboard: Enter/Space or
// ArrowDown opens it, arrows move, Escape closes and returns focus.
export default function ActionMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    itemRefs.current[0]?.focus();
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const items = itemRefs.current.filter(Boolean) as HTMLButtonElement[];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className="ui-menu" ref={rootRef}>
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className="ui-menu__trigger"
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        ref={triggerRef}
        type="button"
      >
        <Icon name="dots" size={20} />
      </button>
      {open ? (
        <div className="ui-menu__panel" id={menuId} onKeyDown={onMenuKeyDown} role="menu">
          {actions.map((action, index) => (
            <button
              className={`ui-menu__item${action.tone === 'danger' ? ' is-danger' : ''}`}
              key={action.label}
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                action.onSelect();
              }}
              ref={(element) => { itemRefs.current[index] = element; }}
              role="menuitem"
              tabIndex={-1}
              type="button"
            >
              {action.icon ? <Icon name={action.icon} size={17} /> : null}
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
