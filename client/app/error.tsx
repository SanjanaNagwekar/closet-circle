'use client';

import { useEffect } from 'react';
import Link from 'next/link';

// Catches errors thrown while rendering a route so one broken page doesn't
// blank the whole app.
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="route-state">
      <div className="route-state__inner">
        <p className="eyebrow">Something went wrong</p>
        <h1 className="route-state__title">We couldn&apos;t load this page</h1>
        <p className="route-state__copy">
          Please try again. If it keeps happening, head back to Explore and try once more in a few minutes.
        </p>
        {error.digest ? <p className="route-state__meta">Reference: {error.digest}</p> : null}
        <div className="route-state__actions">
          <button className="ui-button ui-button--primary" onClick={reset} type="button">
            Try again
          </button>
          <Link className="ui-button ui-button--ghost" href="/explore">Go to Explore</Link>
        </div>
      </div>
    </main>
  );
}
