'use client';

import { useEffect, useRef, useState } from 'react';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { askAssistant, type AssistantReply } from '@/lib/assistant';
import { itemHref, priceSummary } from '@/lib/listings';
import SiteFooter from '../components/SiteFooter';
import SiteHeader from '../components/SiteHeader';
import ItemRow from '../components/ui/ItemRow';
import PageHeader from '../components/ui/PageHeader';
import ProposalCard from './ProposalCard';

interface Turn {
  message: string;
  // Missing until the answer arrives.
  reply?: AssistantReply;
}

const MAX_LENGTH = 1000;
const EXAMPLES = [
  'I need a dress for a wedding next Saturday, size small, under $60 total',
  'Find me a warm coat to buy, size medium, under $50',
  'Is it better to rent or buy a black top in size large?',
];

function AssistantPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  // What the assistant is doing right now, or empty when it is not working.
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastTurnRef = useRef<HTMLLIElement>(null);
  const requestRef = useRef<AbortController | null>(null);

  const conversationId = turns.findLast((turn) => turn.reply)?.reply?.conversationId;
  const newestProposal = turns.findLast((turn) => turn.reply?.proposal);

  // Leaving the page stops the answer.
  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    lastTurnRef.current?.scrollIntoView({ block: 'start' });
  }, [turns]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || progress) return;
    const request = new AbortController();
    requestRef.current = request;
    setTurns([...turns, { message }]);
    setDraft('');
    setError('');
    setProgress('Thinking');
    inputRef.current?.focus();
    try {
      const reply = await askAssistant(message, { conversationId, signal: request.signal, onProgress: setProgress });
      setTurns([...turns, { message, reply }]);
    } catch (failure) {
      if (request.signal.aborted) return;
      // The API forgets a message it could not answer. Put it back in the
      // box so it can be sent again.
      setTurns(turns);
      setDraft((current) => current || message);
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Please try again.');
    }
    setProgress('');
  };

  const startOver = () => {
    requestRef.current?.abort();
    setTurns([]);
    setProgress('');
    setError('');
    inputRef.current?.focus();
  };

  return (
    <div className="app-page">
      <SiteHeader />
      <main className="app-page__inner assistant">
        <PageHeader
          actions={turns.length > 0 ? (
            <button className="ui-button ui-button--ghost" onClick={startOver} type="button">New chat</button>
          ) : null}
          description="Say what you need, when, and your budget. Nothing is requested or added to your cart until you approve it."
          eyebrow="Rental assistant"
          title="What are you looking for?"
        />

        {turns.length === 0 ? (
          <ul className="assistant__examples">
            {EXAMPLES.map((example) => (
              <li key={example}>
                <button className="ui-button ui-button--ghost" onClick={() => send(example)} type="button">{example}</button>
              </li>
            ))}
          </ul>
        ) : null}

        <ol aria-label="Conversation" aria-live="polite" className="assistant__log">
          {turns.map((turn, index) => (
            <li key={index} ref={index === turns.length - 1 ? lastTurnRef : undefined}>
              <p className="assistant__message">
                <span className="ui-visually-hidden">You: </span>{turn.message}
              </p>
              {turn.reply ? (
                <div className="assistant__reply">
                  <p><span className="ui-visually-hidden">Assistant: </span>{turn.reply.text}</p>
                  {turn.reply.proposal ? (
                    <ProposalCard
                      isNewest={turn === newestProposal}
                      onDecline={() => inputRef.current?.focus()}
                      proposal={turn.reply.proposal}
                    />
                  ) : null}
                  {turn.reply.listings.length > 0 ? (
                    <>
                      <h2 className="assistant__compared">{turn.reply.proposal ? 'Also considered' : 'Listings I looked at'}</h2>
                      <div className="ui-list">
                        {turn.reply.listings.map((listing) => (
                          <ItemRow
                            details={<p>Size {listing.size}</p>}
                            href={itemHref(listing.post_id)}
                            image={listing.images[0]}
                            key={listing.post_id}
                            newTab
                            amount={priceSummary(listing)}
                            overline={listing.lister.display}
                            title={listing.title}
                          />
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>

        <p className="assistant__progress" role="status">{progress ? `${progress}…` : ''}</p>
        {error ? <p className="ui-field__error" role="alert">{error}</p> : null}

        <form
          className="assistant__composer"
          onSubmit={(event) => {
            event.preventDefault();
            send(draft);
          }}
        >
          <label className="ui-visually-hidden" htmlFor="assistant-message">Message</label>
          <textarea
            id="assistant-message"
            maxLength={MAX_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // Enter sends and Shift+Enter adds a line. Enter that finishes
              // a word in an input method, such as Japanese, does neither.
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send(draft);
              }
            }}
            placeholder="A dress for a wedding, size small, under $60"
            ref={inputRef}
            rows={2}
            value={draft}
          />
          <button className="ui-button ui-button--primary" disabled={!draft.trim() || Boolean(progress)} type="submit">Send</button>
        </form>
      </main>
      <SiteFooter />
    </div>
  );
}

export default withPageAuthRequired(AssistantPage);
