'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { addDays, rentalDayCount } from '@/lib/dates';

export interface DateRange {
  start?: string;
  end?: string;
}

interface DateRangeCalendarProps {
  value: DateRange;
  onChange: (range: DateRange) => void;
  // Earliest selectable date (YYYY-MM-DD), usually today in the app timezone.
  minDate: string;
  // Minimum inclusive length of a range, in days.
  minDays?: number;
  // Extra unavailable dates, for example existing bookings (Phase 2).
  isDateDisabled?: (date: string) => boolean;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function monthKey(date: string) {
  return date.slice(0, 7);
}

function shiftMonth(month: string, offset: number) {
  const [year, monthIndex] = month.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, monthIndex - 1 + offset, 1));
  return shifted.toISOString().slice(0, 7);
}

function monthDays(month: string) {
  const [year, monthIndex] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, monthIndex - 1, 1));
  const count = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const days = Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
  return { leadingBlanks: first.getUTCDay(), days };
}

function label(date: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...options });
}

// A one-month calendar for picking a date range: the first click sets the
// start, the second sets the end. Days before the minimum length are not
// selectable as an end date, and arrow keys move between days.
export default function DateRangeCalendar({
  value,
  onChange,
  minDate,
  minDays = 1,
  isDateDisabled,
}: DateRangeCalendarProps) {
  const [month, setMonth] = useState(monthKey(value.start ?? minDate));
  const [hovered, setHovered] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState(value.start ?? minDate);
  const gridRef = useRef<HTMLDivElement>(null);
  const shouldMoveFocus = useRef(false);
  const choosingEnd = Boolean(value.start && !value.end);
  const earliestEnd = value.start ? addDays(value.start, minDays - 1) : null;
  const { leadingBlanks, days } = useMemo(() => monthDays(month), [month]);

  useEffect(() => {
    if (!shouldMoveFocus.current) return;
    shouldMoveFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]);

  const unavailable = (date: string) => date < minDate || Boolean(isDateDisabled?.(date));
  const tooShortAsEnd = (date: string) => (
    choosingEnd && earliestEnd !== null && date >= value.start! && date < earliestEnd
  );

  // The end of the highlighted range: the chosen end, or the hovered day while
  // choosing an end.
  const previewEnd = value.end
    ?? (choosingEnd && hovered && earliestEnd && hovered >= earliestEnd ? hovered : undefined);

  const select = (date: string) => {
    if (unavailable(date)) return;
    if (!value.start || value.end || date < value.start) {
      onChange({ start: date, end: undefined });
      return;
    }
    if (tooShortAsEnd(date)) return;
    // Don't let a range span an unavailable day.
    for (let day = value.start; day <= date; day = addDays(day, 1)) {
      if (unavailable(day)) {
        onChange({ start: date, end: undefined });
        return;
      }
    }
    onChange({ start: value.start, end: date });
  };

  const moveFocus = (date: string) => {
    if (date < minDate) return;
    shouldMoveFocus.current = true;
    setFocusDate(date);
    if (monthKey(date) !== month) setMonth(monthKey(date));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, date: string) => {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in offsets) {
      event.preventDefault();
      moveFocus(addDays(date, offsets[event.key]));
    }
  };

  const canGoBack = month > monthKey(minDate);
  const rovingDate = monthKey(focusDate) === month ? focusDate : days.find((day) => !unavailable(day)) ?? days[0];

  return (
    <div className="ui-calendar">
      <div className="ui-calendar__header">
        <button
          aria-label="Previous month"
          className="ui-calendar__nav"
          disabled={!canGoBack}
          onClick={() => setMonth(shiftMonth(month, -1))}
          type="button"
        >
          ‹
        </button>
        <h3 aria-live="polite" className="ui-calendar__month">
          {label(`${month}-01`, { month: 'long', year: 'numeric' })}
        </h3>
        <button
          aria-label="Next month"
          className="ui-calendar__nav"
          onClick={() => setMonth(shiftMonth(month, 1))}
          type="button"
        >
          ›
        </button>
      </div>

      <div className="ui-calendar__weekdays" aria-hidden="true">
        {WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}
      </div>

      <div
        aria-label="Choose rental dates"
        className="ui-calendar__grid"
        onMouseLeave={() => setHovered(null)}
        ref={gridRef}
        role="group"
      >
        {Array.from({ length: leadingBlanks }, (_, index) => <span key={`blank-${index}`} />)}
        {days.map((date) => {
          const disabled = unavailable(date) || (tooShortAsEnd(date) && date !== value.start);
          const isStart = date === value.start;
          const isEnd = date === value.end;
          const inRange = Boolean(value.start && previewEnd && date > value.start && date < previewEnd);
          const isPreviewEnd = !value.end && date === previewEnd;
          const classes = [
            'ui-calendar__day',
            isStart ? 'is-start' : '',
            isEnd ? 'is-end' : '',
            isPreviewEnd ? 'is-preview-end' : '',
            inRange ? 'is-in-range' : '',
            isStart && previewEnd ? 'has-range' : '',
            date === minDate ? 'is-today' : '',
          ].filter(Boolean).join(' ');
          return (
            <button
              aria-disabled={disabled || undefined}
              aria-label={`${label(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${
                isStart ? ', start date' : isEnd ? ', end date' : ''
              }${unavailable(date) ? ', unavailable' : ''}`}
              aria-pressed={isStart || isEnd}
              className={classes}
              data-date={date}
              key={date}
              onClick={() => select(date)}
              onFocus={() => setFocusDate(date)}
              onKeyDown={(event) => onKeyDown(event, date)}
              onMouseEnter={() => setHovered(date)}
              tabIndex={date === rovingDate ? 0 : -1}
              type="button"
            >
              <span>{Number(date.slice(8))}</span>
            </button>
          );
        })}
      </div>

      <p className="ui-calendar__hint" aria-live="polite">
        {!value.start
          ? 'Select your pickup date.'
          : !value.end
            ? `Select your return date${minDays > 1 ? ` (at least ${minDays} days in total)` : ''}.`
            : `${rentalDayCount(value.start, value.end)} days selected. Click a date to start over.`}
      </p>
    </div>
  );
}
