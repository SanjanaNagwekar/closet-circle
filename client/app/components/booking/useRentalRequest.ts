'use client';

import { useCallback, useEffect, useState } from 'react';

import { apiUrl } from '@/lib/api';
import { type Availability, quoteRental, type RentalQuote, type RentalRequest } from '@/lib/rentals';
import type { DateRange } from '../ui/DateRangeCalendar';
import { useToast } from '../ui/Toast';

interface UseRentalRequestOptions {
  postId: number | string;
  // Load availability only once it is needed, for example when a modal opens.
  enabled?: boolean;
  onSent?: (rental: RentalRequest) => void;
}

export interface RentalRequestState {
  availability: Availability | null;
  loadError: string;
  reload: () => void;
  range: DateRange;
  setRange: (range: DateRange) => void;
  message: string;
  setMessage: (message: string) => void;
  quote: RentalQuote | null;
  isSending: boolean;
  send: () => Promise<void>;
}

// Choosing dates for a listing and asking to rent it: loads when the item is
// free, works out the price, and sends the request.
export default function useRentalRequest({ postId, enabled = true, onSent }: UseRentalRequestOptions): RentalRequestState {
  const { showToast } = useToast();
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loadError, setLoadError] = useState('');
  const [range, setRange] = useState<DateRange>({});
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const response = await fetch(apiUrl(`/api/listings/${postId}/availability`));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load the calendar');
      setAvailability(data.availability);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load the calendar');
    }
  }, [postId]);

  useEffect(() => {
    if (!enabled) return;
    setRange({});
    setMessage('');
    setAvailability(null);
    load();
  }, [enabled, load]);

  const quote = availability && range.start && range.end
    ? quoteRental(availability, range.start, range.end)
    : null;

  const send = async () => {
    if (!quote || isSending) return;
    setIsSending(true);
    try {
      const response = await fetch(apiUrl(`/api/listings/${postId}/rental-requests`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: range.start,
          endDate: range.end,
          total: quote.total,
          message: message.trim() || undefined,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        onSent?.(data.rental);
        return;
      }
      showToast(data.error || 'Could not send your request', { tone: 'error' });
      // Someone else booked the dates, or the owner changed the price. A
      // price change keeps the dates, so the new total is shown for review.
      if (response.status === 409) {
        if (!data.quote) setRange({});
        await load();
      }
    } catch {
      showToast('Could not reach the server. Please try again.', { tone: 'error' });
    } finally {
      setIsSending(false);
    }
  };

  return {
    availability, loadError, reload: load, range, setRange, message, setMessage, quote, isSending, send,
  };
}
