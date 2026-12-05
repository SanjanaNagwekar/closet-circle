import { Skeleton, SkeletonList } from './components/ui/Skeleton';

// Shown while a route segment loads. Page-specific skeletons can override it
// with their own loading.tsx.
export default function Loading() {
  return (
    <main className="route-state">
      <div className="route-state__inner route-state__inner--wide">
        <Skeleton height="0.8rem" width={120} />
        <Skeleton className="route-state__title-skeleton" height="2.2rem" width="45%" />
        <SkeletonList count={3} label="Loading page…" />
      </div>
    </main>
  );
}
