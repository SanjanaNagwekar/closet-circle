'use client';

import { formatCalendarDate } from '@/lib/dates';
import { formatMoney } from '@/lib/listings';
import { isBlocked } from '@/lib/rentals';
import DateRangeCalendar from '../ui/DateRangeCalendar';
import { Skeleton } from '../ui/Skeleton';
import PriceBreakdown from './PriceBreakdown';
import type { RentalRequestState } from './useRentalRequest';

interface RentalRequestFormProps {
  request: RentalRequestState;
  // Put the calendar beside the price on wide screens.
  wide?: boolean;
  // The send button, when it is not in a modal's footer.
  action?: React.ReactNode;
}

// The dates, price, and note for a rental request. Used in the booking box
// on the item page and in the modal opened from a listing card.
export default function RentalRequestForm({ request, wide = false, action }: RentalRequestFormProps) {
  const { availability, loadError, range, quote } = request;

  if (loadError) {
    return (
      <div className="rental-form__error">
        <p>{loadError}</p>
        <button className="ui-button ui-button--ghost ui-button--small" onClick={request.reload} type="button">Try again</button>
      </div>
    );
  }
  if (!availability) {
    return (
      <div aria-busy="true" className="rental-form" role="status">
        <span className="ui-visually-hidden">Loading the calendar…</span>
        <Skeleton height="3.6rem" rounded="lg" />
        <Skeleton height="18rem" rounded="lg" />
      </div>
    );
  }

  const { min_rental_days: minDays, max_rental_days: maxDays, blocked } = availability;

  return (
    <div className={`rental-form${wide ? ' rental-form--wide' : ''}`}>
      <div className="rental-form__dates">
        <dl className="rental-dates__summary">
          <div className={!range.start ? 'is-active' : ''}>
            <dt>Pickup</dt>
            <dd>{range.start ? formatCalendarDate(range.start) : 'Add date'}</dd>
          </div>
          <div className={range.start && !range.end ? 'is-active' : ''}>
            <dt>Return</dt>
            <dd>{range.end ? formatCalendarDate(range.end) : 'Add date'}</dd>
          </div>
        </dl>
        <DateRangeCalendar
          isDateDisabled={(date) => isBlocked(blocked, date)}
          maxDays={maxDays}
          minDate={availability.today}
          minDays={minDays}
          onChange={request.setRange}
          value={range}
        />
      </div>

      <div className="rental-form__details">
        {quote ? (
          <>
            <PriceBreakdown quote={quote} />
            <label className="ui-field">
              Message to the owner (optional)
              <textarea
                className="rental-form__message"
                maxLength={500}
                onChange={(event) => request.setMessage(event.target.value)}
                placeholder="Say hello, and when you could pick it up."
                value={request.message}
              />
            </label>
          </>
        ) : (
          <p className="rental-form__terms">
            {formatMoney(availability.price_per_day)} a day, for {minDays === maxDays ? minDays : `${minDays} to ${maxDays}`} days.
            Pick your dates to see the total.
          </p>
        )}
        {action}
      </div>
    </div>
  );
}
