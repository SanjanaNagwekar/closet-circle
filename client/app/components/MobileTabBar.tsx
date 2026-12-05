'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

type TabIcon = 'explore' | 'requests' | 'sell' | 'favorites' | 'profile';

// "Requests" points at the rental dashboard until Phase 2 replaces it with a
// Requests page. "Sell" opens the new-listing editor on the profile page.
const tabs: { href: string; label: string; icon: TabIcon; match: (path: string) => boolean }[] = [
  { href: '/explore', label: 'Explore', icon: 'explore', match: (path) => path.startsWith('/explore') },
  { href: '/profile/rentals', label: 'Requests', icon: 'requests', match: (path) => path.startsWith('/profile/rentals') },
  { href: '/profile?sell=1', label: 'Sell', icon: 'sell', match: () => false },
  { href: '/favorites', label: 'Favorites', icon: 'favorites', match: (path) => path.startsWith('/favorites') },
  {
    href: '/profile',
    label: 'Profile',
    icon: 'profile',
    match: (path) => path === '/profile' || (path.startsWith('/profile/') && !path.startsWith('/profile/rentals')),
  },
];

function Icon({ name }: { name: TabIcon }) {
  const common = {
    'aria-hidden': true,
    fill: 'none',
    height: 22,
    stroke: 'currentColor',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeWidth: 1.7,
    viewBox: '0 0 24 24',
    width: 22,
  };
  switch (name) {
    case 'explore':
      return <svg {...common}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
    case 'requests':
      return <svg {...common}><rect height="16" rx="2" width="18" x="3" y="5" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
    case 'sell':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></svg>;
    case 'favorites':
      return <svg {...common}><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8Z" /></svg>;
    case 'profile':
      return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></svg>;
  }
}

export default function MobileTabBar() {
  const pathname = usePathname() || '/';

  return (
    <nav aria-label="App tabs" className="mobile-tab-bar">
      {tabs.map((tab) => {
        const active = tab.match(pathname);
        return (
          <Link
            aria-current={active ? 'page' : undefined}
            className={`mobile-tab-bar__tab${active ? ' is-active' : ''}${tab.icon === 'sell' ? ' mobile-tab-bar__tab--sell' : ''}`}
            href={tab.href}
            key={tab.label}
          >
            <Icon name={tab.icon} />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
