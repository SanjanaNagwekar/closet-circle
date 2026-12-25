'use client';

import Modal from '../ui/Modal';
import { useToast } from '../ui/Toast';
import RentalRequestForm from './RentalRequestForm';
import useRentalRequest from './useRentalRequest';

interface RentalRequestModalProps {
  postId: number | string;
  title: string;
  open: boolean;
  onClose: () => void;
  // Where to sign in first, for a visitor without a session.
  signInHref?: string;
}

// Request a rental from anywhere a listing is shown.
export default function RentalRequestModal({ postId, title, open, onClose, signInHref }: RentalRequestModalProps) {
  const { showToast } = useToast();
  const request = useRentalRequest({
    postId,
    enabled: open,
    onSent: () => {
      showToast('Request sent. The owner has 24 hours to reply.', { tone: 'success' });
      onClose();
    },
  });

  return (
    <Modal
      dismissible={!request.isSending}
      footer={(
        <>
          <button className="ui-button ui-button--ghost" disabled={request.isSending} onClick={onClose} type="button">
            Cancel
          </button>
          {signInHref ? (
            <a className="ui-button ui-button--primary" href={signInHref}>Sign in to rent</a>
          ) : (
            <button
              className="ui-button ui-button--primary"
              disabled={request.isSending || !request.quote}
              onClick={request.send}
              type="button"
            >
              {request.isSending ? 'Sending…' : 'Send request'}
            </button>
          )}
        </>
      )}
      onClose={onClose}
      open={open}
      size="lg"
      title={`Rent ${title}`}
    >
      <RentalRequestForm request={request} wide />
    </Modal>
  );
}
