import Link from 'next/link';

import SiteFooter from './components/SiteFooter';
import SiteHeader from './components/SiteHeader';

export const metadata = {
  title: 'Page not found | Closet Circle',
};

export default function NotFound() {
  return (
    <div className="page-shell flex min-h-screen flex-col">
      <SiteHeader />
      <main className="route-state flex-1">
        <div className="route-state__inner">
          <p className="eyebrow">404</p>
          <h1 className="route-state__title">This page isn&apos;t in the closet</h1>
          <p className="route-state__copy">
            The link may be old, or the item may no longer be shared. Browse what&apos;s available instead.
          </p>
          <div className="route-state__actions">
            <Link className="ui-button ui-button--primary" href="/explore">Explore listings</Link>
            <Link className="ui-button ui-button--ghost" href="/">Home</Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
