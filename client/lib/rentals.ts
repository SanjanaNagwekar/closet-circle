// Rental requests and availability, as the booking API returns them, with
// small helpers for showing them. Prices and rules match server/booking.js,
// which always has the final say.

import { addDays, formatCalendarDate, rentalDayCount, todayInAppTimeZone } from './dates';
import { formatMoney } from './listings';

export interface DateSpan {
  start: string;
  end: string;
}

export interface Availability {
  today: string;
  can_request: boolean;
  min_rental_days: number;
  max_rental_days: number;
  price_per_day: number;
  cleaning_fee: number;
  deposit_amount: number;
  // Days the item is taken. The API never says why.
  blocked: DateSpan[];
}

export interface RentalQuote {
  days: number;
  daily_rate: number;
  rental_fee: number;
  cleaning_fee: number;
  deposit_amount: number;
  total: number;
}

export type RentalStatus = 'pending' | 'approved' | 'declined' | 'cancelled' | 'completed' | 'expired';
export type RentalAction = 'approved' | 'declined' | 'cancelled' | 'completed';

export interface RentalRequest {
  rental_id: number;
  post_id: number;
  title: string;
  images: string[];
  start_date: string;
  end_date: string;
  rental_days: number;
  daily_rate: number;
  cleaning_fee: number;
  deposit_amount: number;
  total_amount: number;
  message: string | null;
  status: RentalStatus;
  expires_at: string;
  cancelled_by: 'renter' | 'owner' | null;
  late_cancellation: boolean;
  cancellation: { allowed: boolean; late: boolean; free_until: string };
  renter_public_id: string;
  renter_first_name: string;
  renter_last_name: string;
  seller_public_id: string;
  seller_first_name: string;
  seller_last_name: string;
}

const toCents = (amount: number) => Math.round(amount * 100);

// The price of a rental, worked out in cents so it adds up exactly. The
// total is what is due at pickup, including the refundable deposit.
export function quoteRental(terms: Pick<Availability, 'price_per_day' | 'cleaning_fee' | 'deposit_amount'>, startDate: string, endDate: string): RentalQuote {
  const days = rentalDayCount(startDate, endDate);
  const rentalFee = toCents(terms.price_per_day) * days;
  const total = rentalFee + toCents(terms.cleaning_fee) + toCents(terms.deposit_amount);
  return {
    days,
    daily_rate: terms.price_per_day,
    rental_fee: rentalFee / 100,
    cleaning_fee: terms.cleaning_fee,
    deposit_amount: terms.deposit_amount,
    total: total / 100,
  };
}

export function isBlocked(blocked: DateSpan[], date: string) {
  return blocked.some((span) => date >= span.start && date <= span.end);
}

// "Jul 10, 2026 – Jul 12, 2026"
export function formatDateSpan(start: string, end: string) {
  return start === end ? formatCalendarDate(start) : `${formatCalendarDate(start)} – ${formatCalendarDate(end)}`;
}

// "3 days × $8 + $6 cleaning + $25 deposit"
export function priceNote(rental: Pick<RentalRequest, 'rental_days' | 'daily_rate' | 'cleaning_fee' | 'deposit_amount'>) {
  return [
    `${rental.rental_days} ${rental.rental_days === 1 ? 'day' : 'days'} × ${formatMoney(rental.daily_rate)}`,
    rental.cleaning_fee ? `${formatMoney(rental.cleaning_fee)} cleaning` : null,
    rental.deposit_amount ? `${formatMoney(rental.deposit_amount)} deposit` : null,
  ].filter(Boolean).join(' + ');
}

// Accepted rentals show where they are in time, using today's date in the
// app timezone.
export function rentalBadge(
  rental: Pick<RentalRequest, 'status' | 'start_date' | 'end_date'>,
  today = todayInAppTimeZone(),
): { status: string; label?: string } {
  if (rental.status === 'approved') {
    if (today > rental.end_date) return { status: 'return_due' };
    if (today >= rental.start_date) return { status: 'active' };
    return { status: 'approved', label: 'Accepted' };
  }
  if (rental.status === 'completed') return { status: 'completed', label: 'Returned' };
  return { status: rental.status };
}

// The last day a renter can cancel for free: cancelling is free until 48
// hours before the start date begins.
export function lastFreeCancellationDay(startDate: string) {
  return addDays(startDate, -3);
}

// How long until `instant`: "18 hr 20 min", "12 min", or null once passed.
export function timeLeft(instant: string, now: number): string | null {
  const minutes = Math.ceil((Date.parse(instant) - now) / 60_000);
  if (!(minutes > 0)) return null;
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  return minutes % 60 ? `${hours} hr ${minutes % 60} min` : `${hours} hr`;
}
