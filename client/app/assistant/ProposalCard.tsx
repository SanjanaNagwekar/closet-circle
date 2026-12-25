'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';

import { apiUrl } from '@/lib/api';
import type { Proposal } from '@/lib/assistant';
import { formatMoney, itemHref } from '@/lib/listings';
import { formatDateSpan, type RentalQuote } from '@/lib/rentals';
import PriceBreakdown from '../components/booking/PriceBreakdown';
import ItemRow from '../components/ui/ItemRow';

interface ProposalCardProps {
  proposal: Proposal;
  // Only the newest suggestion can be approved.
  isNewest: boolean;
  onDecline: () => void;
}

// One item the assistant suggests. Approve is an ordinary cart or rental
// request made by the shopper's own browser. The assistant is not involved,
// and the API checks everything again.
export default function ProposalCard({ proposal, isNewest, onDecline }: ProposalCardProps) {
  const headingId = useId();
  const [state, setState] = useState<'open' | 'sending' | 'approved' | 'declined'>('open');
  const [error, setError] = useState('');
  // Set when the owner changed the price after the suggestion was made.
  const [newQuote, setNewQuote] = useState<RentalQuote | null>(null);

  // The buttons go away once a rental or purchase is approved, so move
  // keyboard focus to the result.
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state === 'approved') resultRef.current?.focus();
  }, [state]);

  const { listing, max_total: budget } = proposal;
  const renting = proposal.option === 'rent';
  const quote = renting ? newQuote ?? proposal.quote : null;
  const cost = quote ? quote.rental_fee + quote.cleaning_fee : proposal.cost;
  const alreadyInCart = !renting && proposal.already_in_cart;

  const approve = async () => {
    if (state !== 'open') return;
    setState('sending');
    setError('');
    const [path, body] = renting
      ? [`/api/listings/${listing.post_id}/rental-requests`, {
        startDate: proposal.start_date,
        endDate: proposal.end_date,
        total: quote?.total,
      }]
      : ['/api/profile/cart/items', { postId: listing.post_id }];
    try {
      const response = await fetch(apiUrl(path), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setState('approved');
        return;
      }
      if (data.quote) setNewQuote(data.quote);
      setError(data.error || 'Could not do that. Please try again.');
    } catch {
      setError('Could not reach the server. Please try again.');
    }
    setState('open');
  };

  const decline = () => {
    setState('declined');
    onDecline();
  };

  return (
    <section aria-labelledby={headingId} className="ui-panel assistant-proposal">
      <h2 className="ui-panel__title" id={headingId}>{renting ? 'Rent this?' : 'Buy this?'}</h2>
      <ItemRow
        amount={formatMoney(cost)}
        amountNote={renting ? `${quote?.days} days, with fees` : 'before tax and shipping'}
        details={(
          <>
            {renting ? <p>{formatDateSpan(proposal.start_date, proposal.end_date)}</p> : null}
            <p>Size {listing.size}</p>
          </>
        )}
        href={itemHref(listing.post_id)}
        image={listing.images[0]}
        newTab
        overline={listing.lister.display}
        title={listing.title}
      />
      {quote ? <PriceBreakdown quote={quote} /> : null}
      {budget !== null ? (
        <p className="assistant-proposal__note">
          {formatMoney(cost)} {cost <= budget ? 'of' : 'is over'} your {formatMoney(budget)} budget
          {quote?.deposit_amount ? ', not counting the deposit' : ''}.
        </p>
      ) : null}

      {error ? <p className="ui-field__error" role="alert">{error}</p> : null}

      {state === 'approved' ? (
        <p className="assistant-proposal__result" ref={resultRef} tabIndex={-1}>
          {renting ? (
            <>Request sent. The owner has 24 hours to answer. <Link href="/profile/requests">See your requests</Link></>
          ) : (
            <>Added to your cart. <Link href="/cart">Go to your cart</Link></>
          )}
        </p>
      ) : state === 'declined' ? (
        <p className="assistant-proposal__result">Declined. Nothing was changed.</p>
      ) : !isNewest ? (
        <p className="assistant-proposal__result">Replaced by a newer suggestion.</p>
      ) : alreadyInCart ? (
        <p className="assistant-proposal__result">This is already in your cart. <Link href="/cart">Go to your cart</Link></p>
      ) : (
        <>
          {renting ? (
            <p className="assistant-proposal__note">Approving sends the owner a real request. They have 24 hours to answer.</p>
          ) : null}
          <div className="assistant-proposal__actions">
            <button aria-disabled={state === 'sending'} className="ui-button ui-button--primary" onClick={approve} type="button">
              {state === 'sending' ? 'Sending…' : renting ? 'Approve and send request' : 'Approve and add to cart'}
            </button>
            <button className="ui-button ui-button--ghost" disabled={state === 'sending'} onClick={decline} type="button">
              Decline
            </button>
          </div>
        </>
      )}
    </section>
  );
}
