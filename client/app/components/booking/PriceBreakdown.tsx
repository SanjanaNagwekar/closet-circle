import type { RentalQuote } from '@/lib/rentals';

// Always with cents, so the column is easy to add up.
const money = (amount: number) => `$${amount.toFixed(2)}`;

// What a rental costs: days × daily rate, fees, and the total due at pickup.
export default function PriceBreakdown({ quote }: { quote: RentalQuote }) {
  return (
    <div className="price-breakdown">
      <dl>
        <div><dt>{money(quote.daily_rate)} × {quote.days} days</dt><dd>{money(quote.rental_fee)}</dd></div>
        {quote.cleaning_fee ? <div><dt>Cleaning fee</dt><dd>{money(quote.cleaning_fee)}</dd></div> : null}
        {quote.deposit_amount ? <div><dt>Refundable deposit</dt><dd>{money(quote.deposit_amount)}</dd></div> : null}
        <div className="is-total"><dt>Total due at pickup</dt><dd>{money(quote.total)}</dd></div>
      </dl>
      <p>
        You pay the owner directly{quote.deposit_amount ? `, and get the ${money(quote.deposit_amount)} deposit back after the return` : ''}.
        If they accept, cancelling is free until 48 hours before the rental starts.
      </p>
    </div>
  );
}
