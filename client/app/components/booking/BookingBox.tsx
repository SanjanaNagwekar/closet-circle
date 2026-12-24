'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

import { formatMoney } from '@/lib/listings';
import { formatDateSpan, type RentalRequest } from '@/lib/rentals';
import RentalRequestForm from './RentalRequestForm';
import RentalRequestModal from './RentalRequestModal';
import useRentalRequest from './useRentalRequest';

interface BookingBoxProps {
  postId: number;
  title: string;
  pricePerDay: number;
  // Set when the visitor has to sign in before renting.
  signInHref?: string;
}

// Book from the item page: the calendar and price in the page on wide
// screens, and a bar along the bottom that opens them on phones.
export default function BookingBox({ postId, title, pricePerDay, signInHref }: BookingBoxProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sent, setSent] = useState<RentalRequest | null>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  const request = useRentalRequest({
    postId,
    onSent: (rental) => {
      setSent(rental);
      request.setRange({});
      request.setMessage('');
    },
  });

  // The confirmation is much shorter than the form it replaces, so bring it
  // back into view.
  useEffect(() => {
    if (sent) sentRef.current?.scrollIntoView({ block: 'center' });
  }, [sent]);

  return (
    <>
      <div className="booking-box">
        {sent ? (
          <div className="booking-box__sent" ref={sentRef} role="status">
            <h3>Request sent</h3>
            <p>{formatDateSpan(sent.start_date, sent.end_date)} · {formatMoney(sent.total_amount)}</p>
            <p>{sent.seller_first_name || 'The owner'} has 24 hours to accept or decline.</p>
            <div>
              <Link className="ui-button ui-button--primary ui-button--small" href="/profile/requests?tab=sent">View my requests</Link>
              <button className="ui-button ui-button--ghost ui-button--small" onClick={() => setSent(null)} type="button">
                Choose other dates
              </button>
            </div>
          </div>
        ) : (
          <RentalRequestForm
            action={signInHref ? (
              <a className="ui-button ui-button--primary" href={signInHref}>Sign in to rent</a>
            ) : (
              <button
                className="ui-button ui-button--primary"
                disabled={!request.quote || request.isSending}
                onClick={request.send}
                type="button"
              >
                {request.isSending ? 'Sending…' : 'Send request'}
              </button>
            )}
            request={request}
          />
        )}
      </div>

      <div className="booking-bar">
        <p><strong>{formatMoney(pricePerDay)}</strong> a day</p>
        <button className="ui-button ui-button--primary" onClick={() => setSheetOpen(true)} type="button">
          Check dates
        </button>
      </div>
      <RentalRequestModal
        onClose={() => setSheetOpen(false)}
        open={sheetOpen}
        postId={postId}
        signInHref={signInHref}
        title={title}
      />
    </>
  );
}
