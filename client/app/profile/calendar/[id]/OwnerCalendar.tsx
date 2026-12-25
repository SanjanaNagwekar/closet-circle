'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { addDays } from '@/lib/dates';
import { itemHref, type Visibility } from '@/lib/listings';
import { formatDateSpan, isBlocked, type RentalStatus, rentalBadge } from '@/lib/rentals';
import DateRangeCalendar, { type DateRange } from '../../../components/ui/DateRangeCalendar';
import EmptyState from '../../../components/ui/EmptyState';
import { Skeleton } from '../../../components/ui/Skeleton';
import StatusBadge from '../../../components/ui/StatusBadge';
import { useToast } from '../../../components/ui/Toast';
import AccountShell from '../../AccountShell';

interface Booking {
  rental_id: number;
  status: RentalStatus;
  start_date: string;
  end_date: string;
  total_amount: number;
  renter_first_name: string;
  renter_last_name: string;
}

interface Blackout {
  blackout_id: number;
  start_date: string;
  end_date: string;
}

interface CalendarData {
  today: string;
  listing: {
    post_id: number;
    title: string;
    image: string | null;
    rent_visibility: Visibility;
    listing_status: string;
    sold: boolean;
    buffer_days: number;
  };
  bookings: Booking[];
  blackouts: Blackout[];
}

const LEGEND = [
  { className: 'is-booked', label: 'Rented out' },
  { className: 'is-requested', label: 'Requested' },
  { className: 'is-blackout', label: 'Blocked by you' },
  { className: 'is-cleaning', label: 'Cleaning' },
];

const span = (item: { start_date: string; end_date: string }) => ({ start: item.start_date, end: item.end_date });

// The owner's calendar for one listing: who has it when, and the days they
// want to keep for themselves.
function OwnerCalendar({ id }: { id: string }) {
  const { showToast } = useToast();
  const [calendar, setCalendar] = useState<CalendarData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [range, setRange] = useState<DateRange>({});
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch(apiUrl(`/api/profile/listings/${encodeURIComponent(id)}/calendar`));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this calendar');
      setCalendar(data.calendar);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load this calendar');
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const change = async (request: () => Promise<Response>, done: (data: any) => string) => {
    setIsSaving(true);
    try {
      const response = await request();
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not update your calendar');
      setRange({});
      showToast(done(data), { tone: 'success' });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update your calendar', { tone: 'error' });
    }
    await load();
    setIsSaving(false);
  };

  const blockedDates = `/api/profile/listings/${encodeURIComponent(id)}/blackouts`;
  // A single day needs only one click.
  const lastDay = range.end ?? range.start;

  const block = () => change(
    () => fetch(apiUrl(blockedDates), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate: range.start, endDate: lastDay }),
    }),
    ({ pendingRequestCount: waiting }) => (waiting
      ? `Dates blocked. You still have ${waiting} ${waiting === 1 ? 'request' : 'requests'} to decline for those days.`
      : 'Dates blocked.'),
  );

  const unblock = (blackout: Blackout) => change(
    () => fetch(apiUrl(`${blockedDates}/${blackout.blackout_id}`), { method: 'DELETE' }),
    () => 'Those days can be booked again.',
  );

  if (loadError && !calendar) {
    return (
      <AccountShell active="closet" title="Rental calendar">
        <EmptyState action={{ label: 'Go to my closet', href: '/profile' }} description={loadError} title="We couldn't load this calendar" />
      </AccountShell>
    );
  }

  if (!calendar) {
    return (
      <AccountShell active="closet" title="Rental calendar">
        <div aria-busy="true" className="owner-calendar" role="status">
          <span className="ui-visually-hidden">Loading the calendar…</span>
          <Skeleton height="26rem" rounded="lg" />
          <Skeleton height="14rem" rounded="lg" />
        </div>
      </AccountShell>
    );
  }

  const { listing, bookings, blackouts, today } = calendar;
  const accepted = bookings.filter((booking) => booking.status === 'approved');
  const requested = bookings.filter((booking) => booking.status === 'pending');
  const booked = accepted.map(span);
  const blocked = blackouts.map(span);
  const requestedDays = requested.map(span);
  const cleaning = accepted.map((booking) => ({
    start: addDays(booking.start_date, -listing.buffer_days),
    end: addDays(booking.end_date, listing.buffer_days),
  }));

  const dayMark = (date: string) => {
    if (isBlocked(booked, date)) return { className: 'is-booked', label: 'rented out' };
    if (isBlocked(blocked, date)) return { className: 'is-blackout', label: 'blocked by you' };
    if (isBlocked(requestedDays, date)) return { className: 'is-requested', label: 'requested' };
    if (isBlocked(cleaning, date)) return { className: 'is-cleaning', label: 'kept free for cleaning' };
    return undefined;
  };

  const notRentable = listing.sold
    ? 'This item has been sold, so nobody can book it.'
    : listing.listing_status !== 'published'
      ? 'This listing isn\'t published, so nobody can book it.'
      : listing.rent_visibility === 'off'
        ? 'Renting is turned off for this listing, so nobody can book it.'
        : null;

  return (
    <AccountShell
      actions={<Link className="ui-button ui-button--ghost" href={itemHref(listing.post_id)}>View item page</Link>}
      active="closet"
      description={<>Rental calendar for <strong>{listing.title}</strong>.</>}
      title="Rental calendar"
    >
      {notRentable ? <p className="owner-calendar__notice">{notRentable}</p> : null}
      <div className="owner-calendar">
        <section aria-labelledby="owner-calendar-block" className="ui-panel">
          <h2 className="ui-panel__title" id="owner-calendar-block">Block off dates</h2>
          <p className="owner-calendar__intro">Choose days when you need this item yourself. Nobody can request them.</p>
          <DateRangeCalendar
            dayMark={dayMark}
            endLabel="last day"
            isDateDisabled={(date) => isBlocked(booked, date) || isBlocked(blocked, date)}
            minDate={today}
            onChange={setRange}
            startLabel="first day to block"
            value={range}
          />
          <ul className="owner-calendar__legend">
            {LEGEND.filter((entry) => entry.className !== 'is-cleaning' || listing.buffer_days > 0).map((entry) => (
              <li key={entry.className}><span aria-hidden="true" className={entry.className} /> {entry.label}</li>
            ))}
          </ul>
          <button className="ui-button ui-button--primary" disabled={!range.start || isSaving} onClick={block} type="button">
            {isSaving ? 'Saving…' : range.start ? `Block ${formatDateSpan(range.start, lastDay!)}` : 'Block dates'}
          </button>
        </section>

        <div className="owner-calendar__side">
          <section aria-labelledby="owner-calendar-bookings" className="ui-panel">
            <h2 className="ui-panel__title" id="owner-calendar-bookings">Bookings</h2>
            {bookings.length === 0 ? <p className="owner-calendar__empty">No bookings or requests yet.</p> : (
              <ul className="owner-calendar__list">
                {bookings.map((booking) => {
                  const badge = rentalBadge(booking, today);
                  return (
                    <li key={booking.rental_id}>
                      <div>
                        <strong>{booking.renter_first_name} {booking.renter_last_name}</strong>
                        <span>{formatDateSpan(booking.start_date, booking.end_date)}</span>
                      </div>
                      <StatusBadge label={badge.label} status={badge.status} />
                    </li>
                  );
                })}
              </ul>
            )}
            {bookings.length ? <Link className="owner-calendar__link" href="/profile/requests?tab=received">Go to requests</Link> : null}
          </section>

          <section aria-labelledby="owner-calendar-blocked" className="ui-panel">
            <h2 className="ui-panel__title" id="owner-calendar-blocked">Blocked dates</h2>
            {blackouts.length === 0 ? <p className="owner-calendar__empty">You haven&apos;t blocked any dates.</p> : (
              <ul className="owner-calendar__list">
                {blackouts.map((blackout) => (
                  <li key={blackout.blackout_id}>
                    <div><strong>{formatDateSpan(blackout.start_date, blackout.end_date)}</strong></div>
                    <button
                      aria-label={`Unblock ${formatDateSpan(blackout.start_date, blackout.end_date)}`}
                      className="ui-button ui-button--ghost ui-button--small"
                      disabled={isSaving}
                      onClick={() => unblock(blackout)}
                      type="button"
                    >
                      Unblock
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </AccountShell>
  );
}

export default withPageAuthRequired(OwnerCalendar);
