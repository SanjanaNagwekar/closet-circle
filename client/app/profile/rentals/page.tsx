'use client';

import { useCallback, useEffect, useState } from 'react';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { formatCalendarDate, rentalDayCount, todayInAppTimeZone } from '@/lib/dates';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import EmptyState from '../../components/ui/EmptyState';
import ItemRow from '../../components/ui/ItemRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import StatusBadge from '../../components/ui/StatusBadge';
import Tabs from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import AccountShell from '../AccountShell';

type RentalStatus = 'pending' | 'approved' | 'declined' | 'cancelled' | 'completed';
type RentalAction = 'approved' | 'declined' | 'cancelled' | 'completed';
type View = 'buyer' | 'seller';

interface RentalRequest {
  rental_id: number;
  post_id: number;
  title: string;
  description: string;
  images: string[];
  start_date: string;
  end_date: string;
  daily_rate: number;
  status: RentalStatus;
  renter_first_name: string;
  renter_last_name: string;
  seller_first_name: string;
  seller_last_name: string;
}

interface PendingAction {
  rental: RentalRequest;
  status: RentalAction;
}

// Approved rentals show where they are in time, using today's date in the
// app timezone (not UTC).
function badgeFor(rental: RentalRequest, today: string): { status: string; label?: string } {
  if (rental.status === 'approved') {
    if (today > rental.end_date) return { status: 'return_due' };
    if (today >= rental.start_date) return { status: 'active' };
    return { status: 'approved', label: 'Upcoming' };
  }
  if (rental.status === 'completed') return { status: 'completed', label: 'Returned' };
  return { status: rental.status };
}

const ACTION_COPY: Record<RentalAction, {
  title: string;
  confirmLabel: string;
  tone: 'default' | 'danger';
  success: string;
}> = {
  approved: { title: 'Approve this request?', confirmLabel: 'Approve', tone: 'default', success: 'Request approved.' },
  declined: { title: 'Decline this request?', confirmLabel: 'Decline', tone: 'danger', success: 'Request declined.' },
  cancelled: { title: 'Cancel your request?', confirmLabel: 'Cancel request', tone: 'danger', success: 'Request cancelled.' },
  completed: { title: 'Mark this item as returned?', confirmLabel: 'Mark returned', tone: 'default', success: 'Rental marked as returned.' },
};

function actionDescription({ rental, status }: PendingAction) {
  const dates = `${formatCalendarDate(rental.start_date)} – ${formatCalendarDate(rental.end_date)}`;
  const renter = `${rental.renter_first_name} ${rental.renter_last_name}`.trim();
  switch (status) {
    case 'approved':
      return `${renter} will have ${rental.title} for ${dates}. Any other pending requests for overlapping dates will be declined automatically.`;
    case 'declined':
      return `${renter}'s request for ${dates} will be declined.`;
    case 'cancelled':
      return `Your request for ${rental.title} (${dates}) will be withdrawn.`;
    case 'completed':
      return `Confirm that ${rental.title} is back with you. This can't be undone.`;
  }
}

function RentalsPage() {
  const { showToast } = useToast();
  const [view, setView] = useState<View>('buyer');
  const [buyerRentals, setBuyerRentals] = useState<RentalRequest[]>([]);
  const [sellerRentals, setSellerRentals] = useState<RentalRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const today = todayInAppTimeZone();

  const fetchRentals = useCallback(async () => {
    const [buyerResponse, sellerResponse] = await Promise.all([
      fetch(apiUrl('/api/profile/rentals/buyer')),
      fetch(apiUrl('/api/profile/rentals/seller')),
    ]);
    const [buyerData, sellerData] = await Promise.all([buyerResponse.json(), sellerResponse.json()]);
    if (!buyerResponse.ok) throw new Error(buyerData.error || 'Could not load your rentals');
    if (!sellerResponse.ok) throw new Error(sellerData.error || 'Could not load rental requests');
    setBuyerRentals(buyerData.rentals);
    setSellerRentals(sellerData.rentals);
    return { sent: buyerData.rentals.length as number, received: sellerData.rentals.length as number };
  }, []);

  const loadRentals = useCallback(async () => {
    setIsLoading(true);
    setLoadError('');
    try {
      await fetchRentals();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load rentals');
    } finally {
      setIsLoading(false);
    }
  }, [fetchRentals]);

  useEffect(() => {
    setIsLoading(true);
    fetchRentals()
      .then(({ sent, received }) => {
        // Open on the side that has something in it.
        if (sent === 0 && received > 0) setView('seller');
      })
      .catch((error) => setLoadError(error instanceof Error ? error.message : 'Could not load rentals'))
      .finally(() => setIsLoading(false));
  }, [fetchRentals]);

  const confirmAction = async () => {
    if (!pendingAction) return;
    const { rental, status } = pendingAction;
    setIsUpdating(true);
    try {
      const response = await fetch(apiUrl(`/api/profile/rentals/${rental.rental_id}/status`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update this rental');

      const autoDeclined = Number(data.autoDeclinedCount) || 0;
      if (autoDeclined > 0) {
        // Other requests changed too, so reload both lists.
        await fetchRentals();
        showToast(
          `Request approved. ${autoDeclined} overlapping ${autoDeclined === 1 ? 'request was' : 'requests were'} declined.`,
          { tone: 'success' },
        );
      } else {
        const update = (current: RentalRequest) => (
          current.rental_id === rental.rental_id ? { ...current, status: data.rental.status as RentalStatus } : current
        );
        setBuyerRentals((current) => current.map(update));
        setSellerRentals((current) => current.map(update));
        showToast(ACTION_COPY[status].success, { tone: 'success' });
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update this rental', { tone: 'error' });
    } finally {
      setIsUpdating(false);
      setPendingAction(null);
    }
  };

  const isSeller = view === 'seller';
  const rentals = isSeller ? sellerRentals : buyerRentals;
  const toReview = sellerRentals.filter((rental) => rental.status === 'pending').length;
  const copy = pendingAction ? ACTION_COPY[pendingAction.status] : null;

  const actionsFor = (rental: RentalRequest) => {
    const busy = isUpdating && pendingAction?.rental.rental_id === rental.rental_id;
    const request = (status: RentalAction) => setPendingAction({ rental, status });
    if (!isSeller && rental.status === 'pending') {
      return (
        <button className="ui-button ui-button--ghost ui-button--small" disabled={busy} onClick={() => request('cancelled')} type="button">
          Cancel request
        </button>
      );
    }
    if (isSeller && rental.status === 'pending') {
      return (
        <>
          <button className="ui-button ui-button--primary ui-button--small" disabled={busy} onClick={() => request('approved')} type="button">
            Approve
          </button>
          <button className="ui-button ui-button--ghost ui-button--small" disabled={busy} onClick={() => request('declined')} type="button">
            Decline
          </button>
        </>
      );
    }
    if (isSeller && rental.status === 'approved' && today >= rental.start_date) {
      return (
        <button className="ui-button ui-button--primary ui-button--small" disabled={busy} onClick={() => request('completed')} type="button">
          Mark returned
        </button>
      );
    }
    return null;
  };

  return (
    <AccountShell
      active="rentals"
      description="Requests you've sent, and requests to rent your listings."
      title="Rentals"
    >
      <section className="ui-panel">
        <div className="ui-panel__header">
          <Tabs
            items={[
              { value: 'buyer', label: 'Sent', count: isLoading ? undefined : buyerRentals.length },
              { value: 'seller', label: 'Received', count: isLoading ? undefined : sellerRentals.length },
            ]}
            label="Rental views"
            onChange={setView}
            value={view}
          />
          {toReview > 0 ? (
            <button className="ui-attention" onClick={() => setView('seller')} type="button">
              <span className="ui-attention__dot" />
              {toReview} {toReview === 1 ? 'request is' : 'requests are'} waiting for your reply
            </button>
          ) : null}
        </div>

        {isLoading ? (
          <SkeletonList count={3} label="Loading rentals…" />
        ) : loadError ? (
          <EmptyState action={{ label: 'Try again', onClick: loadRentals }} description={loadError} title="We couldn't load your rentals" />
        ) : rentals.length === 0 ? (
          isSeller ? (
            <EmptyState
              action={{ label: 'List an item', href: '/profile?sell=1' }}
              description="Requests to rent your listings will appear here for you to approve or decline."
              title="No requests to review"
            />
          ) : (
            <EmptyState
              action={{ label: 'Find something to rent', href: '/explore' }}
              description="When you request to rent an item, you can follow it here."
              title="No rental requests yet"
            />
          )
        ) : (
          <div className="ui-list">
            {rentals.map((rental) => {
              const days = rentalDayCount(rental.start_date, rental.end_date);
              const badge = badgeFor(rental, today);
              const otherParty = isSeller
                ? `Requested by ${rental.renter_first_name} ${rental.renter_last_name}`
                : `From ${rental.seller_first_name} ${rental.seller_last_name}`;
              return (
                <ItemRow
                  actions={actionsFor(rental)}
                  amount={`$${(days * rental.daily_rate).toFixed(2)}`}
                  amountNote={`${days} days × $${Number(rental.daily_rate).toFixed(2)}`}
                  badge={<StatusBadge label={badge.label} status={badge.status} />}
                  details={<p>{formatCalendarDate(rental.start_date)} – {formatCalendarDate(rental.end_date)}</p>}
                  image={rental.images[0]}
                  key={rental.rental_id}
                  overline={otherParty}
                  title={rental.title}
                />
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        busy={isUpdating}
        confirmLabel={copy?.confirmLabel}
        description={pendingAction ? actionDescription(pendingAction) : undefined}
        onCancel={() => setPendingAction(null)}
        onConfirm={confirmAction}
        open={pendingAction !== null}
        title={copy?.title ?? ''}
        tone={copy?.tone}
      />
    </AccountShell>
  );
}

export default withPageAuthRequired(RentalsPage);
