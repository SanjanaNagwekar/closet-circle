interface SkeletonProps {
  className?: string;
  width?: string | number;
  height?: string | number;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
}

// A shimmering placeholder block. Hidden from assistive technology; pair it
// with a visually hidden "Loading…" label on the container.
export function Skeleton({ className = '', width, height = '1rem', rounded = 'md' }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={`ui-skeleton ui-skeleton--${rounded} ${className}`}
      style={{ width, height }}
    />
  );
}

// Placeholder for a list row with a thumbnail, as used on the cart and
// rental pages.
export function SkeletonListItem() {
  return (
    <div className="ui-skeleton-row">
      <Skeleton height={88} rounded="lg" width={88} />
      <div className="ui-skeleton-row__text">
        <Skeleton height="1.1rem" width="55%" />
        <Skeleton height="0.9rem" width="35%" />
        <Skeleton height="0.9rem" width="45%" />
      </div>
    </div>
  );
}

export function SkeletonList({ count = 3, label = 'Loading…' }: { count?: number; label?: string }) {
  return (
    <div aria-busy="true" className="ui-skeleton-list" role="status">
      <span className="ui-visually-hidden">{label}</span>
      {Array.from({ length: count }, (_, index) => <SkeletonListItem key={index} />)}
    </div>
  );
}
