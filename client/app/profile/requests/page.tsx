'use client';

import { useCallback, useEffect, useState } from 'react';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { todayInAppTimeZone } from '@/lib/dates';
import { formatMoney } from '@/lib/listings';
import { formatDateSpan, type RentalAction, type RentalRequest, timeLeft } from '@/lib/rentals';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import EmptyState from '../../components/ui/EmptyState';
import { SkeletonList } from '../../components/ui/Skeleton';
import Tabs from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import AccountShell from '../AccountShell';
import RequestCard, { type RequestView } from './RequestCard';

interface PendingAction {
  rental: RentalRequest;
  view: RequestView;
  action: RentalAction;
}

interface ActionCopy {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone: 'default' | 'danger';
  success: string;
}

function copyFor({ rental, view, action }: PendingAction): ActionCopy {
  const dates = formatDateSpan(rental.start_date, rental.end_date);
  const renter = `${rental.renter_first_name} ${rental.renter_last_name}`.trim();
  if (action === 'approved') {
    return {
      title: 'Accept this request?',
      description: `${renter} will rent ${rental.title} for ${dates} and pay you ${formatMoney(rental.total_amount)} at pickup. Other requests that need the item on those days will be declined.`,
      confirmLabel: 'Accept',
      tone: 'default',
      success: 'Request accepted.',
    };
  }
  if (action === 'declined') {
    return {
      title: 'Decline this request?',
      description: `${renter} won't be able to rent ${rental.title} for ${dates}.`,
      confirmLabel: 'Decline',
      tone: 'danger',
      success: 'Request declined.',
    };
  }
  if (action === 'completed') {
    return {
      title: 'Mark this item as returned?',
      description: `Confirm that ${rental.title} is back with you.${rental.deposit_amount ? ` Remember to return the ${formatMoney(rental.deposit_amount)} deposit.` : ''} This can't be undone.`,
      confirmLabel: 'Mark returned',
      tone: 'default',
      success: 'Rental marked as returned.',
    };
  }
  if (rental.status === 'pending') {
    return {
      title: 'Cancel your request?',
      description: `${rental.seller_first_name} won't see your request for ${rental.title} any more.`,
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep it',
      tone: 'danger',
      success: 'Request cancelled.',
    };
  }
  let description = `${rental.title} will be free to book again for ${dates}. There is no charge.`;
  if (view === 'received') {
    description = `You accepted ${renter}'s request for ${dates}. They may be counting on it, so let them know why.`;
  } else if (rental.cancellation.late) {
    description = `This rental starts in less than 48 hours, so ${rental.seller_first_name} may ask you for one day's rental fee (${formatMoney(rental.daily_rate)}).`;
  }
  return {
    title: 'Cancel this rental?',
    description,
    confirmLabel: 'Cancel rental',
    cancelLabel: 'Keep it',
    tone: 'danger',
    success: 'Rental cancelled.',
  };
}

async function loadList(side: 'buyer' | 'seller'): Promise<RentalRequest[]> {
  const response = await fetch(apiUrl(`/api/profile/rentals/${side}`));
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load your requests');
  return data.rentals;
}

// Requests to rent this member's listings ("received") and the ones they
// have sent, with what needs doing first.
function RequestsPage() {
  const { showToast } = useToast();
  const [view, setView] = useState<RequestView>('received');
  const [lists, setLists] = useState<Record<RequestView, RentalRequest[]> | null>(null);
  const [loadError, setLoadError] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const today = todayInAppTimeZone(new Date(now));

  const load = useCallback(async () => {
    const [received, sent] = await Promise.all([loadList('seller'), loadList('buyer')]);
    setLists({ received, sent });
    return { received, sent };
  }, []);

  const changeView = (next: RequestView) => {
    setView(next);
    setShowPast(false);
    window.history.replaceState(null, '', `?tab=${next}`);
  };

  const firstLoad = useCallback(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    const asked = tab === 'sent' || tab === 'received';
    if (asked) setView(tab);
    setLoadError('');
    load()
      .then(({ received, sent }) => {
        // Open on the side that has something in it.
        if (!asked && received.length === 0 && sent.length > 0) setView('sent');
      })
      .catch((error) => setLoadError(error instanceof Error ? error.message : 'Could not load your requests'));
  }, [load]);

  useEffect(() => { firstLoad(); }, [firstLoad]);

  // Keep the expiry countdowns moving.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const confirmAction = async () => {
    if (!pendingAction) return;
    const { rental, action } = pendingAction;
    setIsUpdating(true);
    try {
      const response = await fetch(apiUrl(`/api/profile/rentals/${rental.rental_id}/status`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: action }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update this request');
      const declined = Number(data.autoDeclinedCount) || 0;
      showToast(
        copyFor(pendingAction).success + (declined
          ? ` ${declined} other ${declined === 1 ? 'request was' : 'requests were'} declined.`
          : ''),
        { tone: 'success' },
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update this request', { tone: 'error' });
    }
    // Reload either way: one answer can change other requests, and a failed
    // one usually means the request has already moved on.
    await load().catch(() => undefined);
    setNow(Date.now());
    setIsUpdating(false);
    setPendingAction(null);
  };

  // A request that runs out while the page is open moves to the past section.
  const settle = (rental: RentalRequest): RentalRequest => (
    rental.status === 'pending' && !timeLeft(rental.expires_at, now) ? { ...rental, status: 'expired' } : rental
  );
  const received = (lists?.received ?? []).map(settle);
  const sent = (lists?.sent ?? []).map(settle);
  const rentals = view === 'received' ? received : sent;
  const toAnswer = received.filter((rental) => rental.status === 'pending').length;

  const pending = rentals
    .filter((rental) => rental.status === 'pending')
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at));
  const current = rentals
    .filter((rental) => rental.status === 'approved')
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const past = rentals.filter((rental) => rental.status !== 'pending' && rental.status !== 'approved');
  // With nothing else to show, the past requests are the page.
  const pastOpen = showPast || (pending.length === 0 && current.length === 0);

  const copy = pendingAction ? copyFor(pendingAction) : null;

  const section = (title: string, items: RentalRequest[]) => (items.length ? (
    <section className="request-section">
      <h2 className="request-section__title">{title}</h2>
      <div className="ui-list">
        {items.map((rental) => (
          <RequestCard
            key={rental.rental_id}
            now={now}
            onAction={(action) => setPendingAction({ rental, view, action })}
            rental={rental}
            today={today}
            view={view}
          />
        ))}
      </div>
    </section>
  ) : null);

  return (
    <AccountShell
      active="requests"
      description="Requests to rent your items, and the ones you've sent."
      title="Requests"
    >
      <section className="ui-panel">
        <div className="ui-panel__header">
          <Tabs
            items={[
              { value: 'received', label: 'Received', count: lists ? received.length : undefined },
              { value: 'sent', label: 'Sent', count: lists ? sent.length : undefined },
            ]}
            label="Request views"
            onChange={changeView}
            value={view}
          />
          {view === 'sent' && toAnswer > 0 ? (
            <button className="ui-attention" onClick={() => changeView('received')} type="button">
              <span className="ui-attention__dot" />
              {toAnswer} {toAnswer === 1 ? 'request needs' : 'requests need'} your reply
            </button>
          ) : null}
        </div>

        {loadError ? (
          <EmptyState action={{ label: 'Try again', onClick: firstLoad }} description={loadError} title="We couldn't load your requests" />
        ) : !lists ? (
          <SkeletonList count={3} label="Loading requests…" />
        ) : rentals.length === 0 ? (
          view === 'received' ? (
            <EmptyState
              action={{ label: 'List an item', href: '/profile?sell=1' }}
              description="When someone asks to rent one of your items, you'll have 24 hours to accept or decline here."
              title="No requests yet"
            />
          ) : (
            <EmptyState
              action={{ label: 'Find something to rent', href: '/explore' }}
              description="Pick dates on an item's page to ask its owner. You can follow your request here."
              title="You haven't asked to rent anything"
            />
          )
        ) : (
          <div className="request-sections">
            {section(view === 'received' ? 'Needs your reply' : 'Waiting for a reply', pending)}
            {section('Upcoming and active', current)}
            {past.length && !pastOpen ? (
              <button className="ui-button ui-button--ghost ui-button--small request-section__toggle" onClick={() => setShowPast(true)} type="button">
                Show {past.length} past {past.length === 1 ? 'request' : 'requests'}
              </button>
            ) : null}
            {pastOpen ? section('Past', past) : null}
          </div>
        )}
      </section>

      <ConfirmDialog
        busy={isUpdating}
        cancelLabel={copy?.cancelLabel}
        confirmLabel={copy?.confirmLabel}
        description={copy?.description}
        onCancel={() => setPendingAction(null)}
        onConfirm={confirmAction}
        open={pendingAction !== null}
        title={copy?.title ?? ''}
        tone={copy?.tone}
      />
    </AccountShell>
  );
}

export default withPageAuthRequired(RequestsPage);
