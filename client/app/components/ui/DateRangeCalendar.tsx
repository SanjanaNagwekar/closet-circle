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
  // Maximum inclusive length of a range, in days.
  maxDays?: number;
  // Extra unavailable dates, for example existing bookings.
  isDateDisabled?: (date: string) => boolean;
  // Colors a day and describes it to screen readers, for example "booked".
  dayMark?: (date: string) => { className: string; label: string } | undefined;
  // What the two ends of the range are called.
  startLabel?: string;
  endLabel?: string;
}

// How far ahead to look for the end of an open range.
const MAX_OPEN_RANGE_DAYS = 366;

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
// start, the second sets the end. A range is never shorter than `minDays`,
// longer than `maxDays`, or across an unavailable day. Days that cannot
// begin or end a range are greyed out; while choosing the end, a later day
// out of reach begins a new range instead. Arrow keys move between days.
export default function DateRangeCalendar({
  value,
  onChange,
  minDate,
  minDays = 1,
  maxDays,
  isDateDisabled,
  dayMark,
  startLabel = 'pickup date',
  endLabel = 'return date',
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
  // A range can begin on `date` if the shortest one fits before the next
  // unavailable day.
  const canStart = (date: string) => {
    for (let offset = 0; offset < minDays; offset += 1) {
      if (unavailable(addDays(date, offset))) return false;
    }
    return true;
  };

  // The last day the range being chosen could end on.
  let latestEnd: string | null = null;
  if (choosingEnd) {
    const start = value.start!;
    const limit = addDays(start, (maxDays ?? MAX_OPEN_RANGE_DAYS) - 1);
    latestEnd = start;
    for (let day = addDays(start, 1); day <= limit && !unavailable(day); day = addDays(day, 1)) latestEnd = day;
  }
  const canEnd = (date: string) => (
    choosingEnd && date >= earliestEnd! && date <= latestEnd!
  );
  const tooShortAsEnd = (date: string) => (
    choosingEnd && date > value.start! && date < earliestEnd!
  );
  const selectable = (date: string) => (
    canEnd(date) || (choosingEnd && date === value.start) || (!tooShortAsEnd(date) && canStart(date))
  );

  // The end of the highlighted range: the chosen end, or the hovered day while
  // choosing an end.
  const previewEnd = value.end ?? (hovered && canEnd(hovered) && hovered !== value.start ? hovered : undefined);

  const select = (date: string) => {
    if (!selectable(date)) return;
    if (canEnd(date)) onChange({ start: value.start, end: date });
    else if (choosingEnd && date === value.start) onChange({});
    else onChange({ start: date, end: undefined });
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
  const rovingDate = monthKey(focusDate) === month ? focusDate : days.find(selectable) ?? days[0];

  const shortDate = (date: string) => label(date, { month: 'short', day: 'numeric' });
  let hint = `Select your ${startLabel}.`;
  if (value.start && value.end) {
    const count = rentalDayCount(value.start, value.end);
    hint = `${count} ${count === 1 ? 'day' : 'days'} selected.`;
  } else if (choosingEnd) {
    hint = maxDays !== undefined
      ? `Select your ${endLabel}, ${shortDate(earliestEnd!)}${latestEnd! > earliestEnd! ? ` to ${shortDate(latestEnd!)}` : ''}.`
      : `Select your ${endLabel}.`;
  }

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
          const disabled = !selectable(date);
          const mark = dayMark?.(date);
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
            choosingEnd && !disabled && date > latestEnd! ? 'is-out-of-reach' : '',
            mark?.className ?? '',
          ].filter(Boolean).join(' ');
          return (
            <button
              aria-disabled={disabled || undefined}
              aria-label={`${label(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${
                isStart ? ', start date' : isEnd ? ', end date' : ''
              }${mark ? `, ${mark.label}` : disabled ? ', unavailable' : ''}`}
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

      <div className="ui-calendar__footer">
        <p className="ui-calendar__hint" aria-live="polite">{hint}</p>
        {value.start ? (
          <button className="ui-calendar__clear" onClick={() => onChange({})} type="button">Clear dates</button>
        ) : null}
      </div>
    </div>
  );
}
