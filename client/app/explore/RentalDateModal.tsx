'use client';

import { useEffect, useState } from 'react';

import { formatCalendarDate, MIN_RENTAL_DAYS, rentalDayCount, todayInAppTimeZone } from '@/lib/dates';
import DateRangeCalendar, { type DateRange } from '../components/ui/DateRangeCalendar';
import Modal from '../components/ui/Modal';

interface RentalDateModalProps {
  isSaving: boolean;
  onClose: () => void;
  onConfirm: (startDate: string, endDate: string) => Promise<boolean>;
  open: boolean;
  rate: number;
  title: string;
}

export default function RentalDateModal({
  isSaving,
  onClose,
  onConfirm,
  open,
  rate,
  title,
}: RentalDateModalProps) {
  const [today, setToday] = useState(todayInAppTimeZone);
  const [range, setRange] = useState<DateRange>({});

  useEffect(() => {
    if (!open) return;
    setToday(todayInAppTimeZone());
    setRange({});
  }, [open]);

  const days = range.start && range.end ? rentalDayCount(range.start, range.end) : 0;
  const ready = days >= MIN_RENTAL_DAYS;

  const submit = async () => {
    if (!ready || !range.start || !range.end) return;
    if (await onConfirm(range.start, range.end)) onClose();
  };

  return (
    <Modal
      description="The owner will review your request before the rental is confirmed."
      dismissible={!isSaving}
      footer={(
        <>
          <button className="ui-button ui-button--ghost" disabled={isSaving} onClick={onClose} type="button">
            Cancel
          </button>
          <button
            className="ui-button ui-button--primary"
            disabled={isSaving || !ready}
            onClick={submit}
            type="button"
          >
            {isSaving ? 'Adding…' : 'Add rental request'}
          </button>
        </>
      )}
      onClose={onClose}
      open={open}
      title={`Choose dates for ${title}`}
    >
      <div className="rental-dates">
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
          minDate={today}
          minDays={MIN_RENTAL_DAYS}
          onChange={setRange}
          value={range}
        />

        <div className="rental-dates__total">
          <div>
            <span>
              {ready ? `${days} days × $${rate.toFixed(2)}` : `$${rate.toFixed(2)} per day · ${MIN_RENTAL_DAYS}-day minimum`}
            </span>
            <strong>{ready ? `$${(days * rate).toFixed(2)}` : '—'}</strong>
          </div>
          <p>Estimated rental total; no payment is collected now.</p>
        </div>
      </div>
    </Modal>
  );
}
