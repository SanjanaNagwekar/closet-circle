'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';

import SiteFooter from '../components/SiteFooter';
import SiteHeader from '../components/SiteHeader';
import Icon, { type IconName } from '../components/ui/Icon';
import PageHeader from '../components/ui/PageHeader';

export type AccountSection = 'closet' | 'orders' | 'sales' | 'requests' | 'friends' | 'settings';

const NAV: { section: AccountSection; href: string; label: string; icon: IconName }[] = [
  { section: 'closet', href: '/profile', label: 'My closet', icon: 'closet' },
  { section: 'orders', href: '/profile/order-history', label: 'Orders', icon: 'bag' },
  { section: 'sales', href: '/profile/seller-history', label: 'Sales', icon: 'tag' },
  { section: 'requests', href: '/profile/requests', label: 'Requests', icon: 'calendar' },
  { section: 'friends', href: '/profile/friends', label: 'Friends', icon: 'users' },
  { section: 'settings', href: '/profile/settings', label: 'Settings', icon: 'settings' },
];

interface AccountShellProps {
  active: AccountSection;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

// Shared frame for every account page: site header, page title, section
// navigation (a sidebar on desktop, a scrolling row on phones), and footer.
export default function AccountShell({ active, title, description, actions, children }: AccountShellProps) {
  const navRef = useRef<HTMLElement>(null);

  // On phones the section links scroll sideways; keep the current one in view.
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('.is-active');
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    const offset = current.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    nav.scrollLeft += offset - (nav.clientWidth - current.offsetWidth) / 2;
  }, [active]);

  return (
    <div className="account-shell">
      <SiteHeader />
      <div className="account-shell__inner">
        <PageHeader actions={actions} description={description} eyebrow="Your account" title={title} />
        <div className="account-shell__layout">
          <nav aria-label="Account" className="account-nav" ref={navRef}>
            {NAV.map((item) => (
              <Link
                aria-current={item.section === active ? 'page' : undefined}
                className={`account-nav__link${item.section === active ? ' is-active' : ''}`}
                href={item.href}
                key={item.section}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
                <Icon className="account-nav__chevron" name="chevron-right" size={16} />
              </Link>
            ))}
          </nav>
          <main className="account-shell__main">{children}</main>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
