import Link from 'next/link';

import { formatCalendarDate } from '@/lib/dates';
import { formatMoney, itemHref } from '@/lib/listings';
import {
  formatDateSpan,
  lastFreeCancellationDay,
  priceNote,
  rentalBadge,
  type RentalAction,
  type RentalRequest,
  timeLeft,
} from '@/lib/rentals';
import Icon from '../../components/ui/Icon';
import ItemRow from '../../components/ui/ItemRow';
import StatusBadge from '../../components/ui/StatusBadge';

export type RequestView = 'received' | 'sent';

interface RequestCardProps {
  rental: RentalRequest;
  view: RequestView;
  now: number;
  today: string;
  onAction: (action: RentalAction) => void;
}

// How a request ended, or what to know while it is open.
function noteFor(rental: RentalRequest, view: RequestView, today: string): string | null {
  const mine = view === 'sent';
  switch (rental.status) {
    case 'approved': {
      if (today > rental.end_date) {
        return mine ? 'This is due back. Arrange the return with the owner.' : 'This is due back. Mark it returned once you have it.';
      }
      if (!mine || today >= rental.start_date) return null;
      return rental.cancellation.late
        ? `Starts in less than 48 hours. Cancelling now may cost one day's fee.`
        : `Free to cancel through ${formatCalendarDate(lastFreeCancellationDay(rental.start_date))}.`;
    }
    case 'expired':
      return mine ? 'The owner did not reply within 24 hours.' : 'You did not reply within 24 hours.';
    case 'cancelled': {
      const byMe = (rental.cancelled_by === 'renter') === mine;
      const who = byMe ? 'You' : rental.cancelled_by === 'owner' ? rental.seller_first_name : rental.renter_first_name;
      const late = rental.late_cancellation ? ` less than 48 hours before the start. One day's fee (${formatMoney(rental.daily_rate)}) may apply` : '';
      return rental.cancelled_by ? `${who} cancelled${late}.` : null;
    }
    default:
      return null;
  }
}

// One rental request, as either the owner or the renter sees it.
export default function RequestCard({ rental, view, now, today, onAction }: RequestCardProps) {
  const badge = rentalBadge(rental, today);
  const received = view === 'received';
  const otherName = received
    ? `${rental.renter_first_name} ${rental.renter_last_name}`
    : `${rental.seller_first_name} ${rental.seller_last_name}`;
  const otherId = received ? rental.renter_public_id : rental.seller_public_id;
  const remaining = rental.status === 'pending' ? timeLeft(rental.expires_at, now) : null;
  const note = noteFor(rental, view, today);

  const button = (action: RentalAction, label: string, primary = false) => (
    <button
      className={`ui-button ${primary ? 'ui-button--primary' : 'ui-button--ghost'} ui-button--small`}
      onClick={() => onAction(action)}
      type="button"
    >
      {label}
    </button>
  );

  let actions: React.ReactNode = null;
  if (rental.status === 'pending') {
    actions = received
      ? <>{button('approved', 'Accept', true)}{button('declined', 'Decline')}</>
      : button('cancelled', 'Cancel request');
  } else if (rental.status === 'approved') {
    const canReturn = received && today >= rental.start_date;
    const canCancel = rental.cancellation.allowed;
    if (canReturn || canCancel || received) {
      actions = (
        <>
          {canReturn ? button('completed', 'Mark returned', true) : null}
          {canCancel ? button('cancelled', 'Cancel rental') : null}
          {received ? (
            <Link className="ui-button ui-button--ghost ui-button--small" href={`/profile/calendar/${rental.post_id}`}>
              View calendar
            </Link>
          ) : null}
        </>
      );
    }
  }

  return (
    <ItemRow
      actions={actions}
      amount={formatMoney(rental.total_amount)}
      amountNote={priceNote(rental)}
      badge={<StatusBadge label={badge.label} status={badge.status} />}
      details={(
        <>
          <p className="request-card__dates">{formatDateSpan(rental.start_date, rental.end_date)}</p>
          {remaining ? (
            <p className="request-card__expiry">
              <Icon name="clock" size={14} />
              {received ? `Reply within ${remaining}` : `${rental.seller_first_name} has ${remaining} to reply`}
            </p>
          ) : null}
          {note ? <p>{note}</p> : null}
          {rental.message ? <blockquote className="request-card__message">{rental.message}</blockquote> : null}
        </>
      )}
      href={rental.status === 'pending' || rental.status === 'approved' ? itemHref(rental.post_id) : undefined}
      image={rental.images[0]}
      overline={<>{received ? 'From' : 'To'} <Link href={`/profile/${otherId}`}>{otherName}</Link></>}
      title={rental.title}
    />
  );
}
