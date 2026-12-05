// Status pills for requests, offers, orders, and listings. Later phases add
// statuses here (for example `countered`, `expired`, `picked_up`) so every
// screen labels and colors them the same way.

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'brand';

const STATUS_STYLES: Record<string, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  accepted: { label: 'Accepted', tone: 'success' },
  active: { label: 'Active', tone: 'info' },
  return_due: { label: 'Return due', tone: 'danger' },
  completed: { label: 'Completed', tone: 'brand' },
  declined: { label: 'Declined', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
  purchase: { label: 'Buy', tone: 'brand' },
  rental: { label: 'Rental request', tone: 'info' },
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'success' },
  archived: { label: 'Archived', tone: 'neutral' },
  sold: { label: 'Sold', tone: 'brand' },
};

interface StatusBadgeProps {
  status: string;
  // Overrides the default label for the status.
  label?: string;
  tone?: BadgeTone;
}

export default function StatusBadge({ status, label, tone }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] ?? {
    label: status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, ' '),
    tone: 'neutral' as const,
  };
  return (
    <span className={`ui-badge ui-badge--${tone ?? style.tone}`}>
      {label ?? style.label}
    </span>
  );
}
