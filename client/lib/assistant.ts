// Talking to the rental assistant. The API answers with one JSON object per
// line: progress while it works, then a reply or an error.

import { apiUrl } from './api';
import type { ListingCard } from './listings';
import type { RentalQuote } from './rentals';

interface ProposalBase {
  listing: ListingCard;
  // What counts against the budget: not the refundable deposit.
  cost: number;
  max_total: number | null;
}

export interface RentalProposal extends ProposalBase {
  option: 'rent';
  start_date: string;
  end_date: string;
  quote: RentalQuote;
}

export interface PurchaseProposal extends ProposalBase {
  option: 'buy';
  already_in_cart: boolean;
}

export type Proposal = RentalProposal | PurchaseProposal;

export interface AssistantReply {
  conversationId: string;
  text: string;
  listings: ListingCard[];
  proposal: Proposal | null;
}

type AssistantEvent =
  | { type: 'progress'; message: string }
  | ({ type: 'reply' } & AssistantReply)
  | { type: 'error'; message: string };

const NO_ANSWER = 'The connection was lost. Please try again.';

// Sends one message and resolves with the reply. Throws an Error with a
// message that can be shown to the shopper.
export async function askAssistant(message: string, { conversationId, signal, onProgress }: {
  conversationId?: string;
  signal: AbortSignal;
  onProgress: (message: string) => void;
}): Promise<AssistantReply> {
  const response = await fetch(apiUrl('/api/assistant/messages'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, conversationId }),
    signal,
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || NO_ANSWER);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let unfinished = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error(NO_ANSWER);
    // A chunk can end partway through a line, so keep the rest for later.
    const lines = (unfinished + value).split('\n');
    unfinished = lines.pop() ?? '';
    for (const line of lines) {
      const event: AssistantEvent = JSON.parse(line);
      if (event.type === 'reply') return event;
      if (event.type === 'error') throw new Error(event.message);
      onProgress(event.message);
    }
  }
}
