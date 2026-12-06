'use client';

import { useCallback, useEffect, useState } from 'react';
import { useUser } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import ConfirmDialog from './ui/ConfirmDialog';
import Icon from './ui/Icon';
import { useToast } from './ui/Toast';

export type FriendStatus = 'none' | 'outgoing' | 'incoming' | 'friends' | 'self';

interface FriendButtonProps {
  publicId: string;
  firstName?: string;
  // Called after the friendship changes, for example to refresh counts and
  // friends-only listings.
  onChange?: (status: FriendStatus) => void;
}

async function readJson(response: Response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

// Add friend / Request sent / Accept or decline / Friends, for one member.
// Friends are mutual: a request only becomes a friendship when it is
// accepted, and friends can see each other's friends-only listings.
export default function FriendButton({ publicId, firstName = 'this member', onChange }: FriendButtonProps) {
  const { user, isLoading } = useUser();
  const { showToast } = useToast();
  const [status, setStatus] = useState<FriendStatus | null>(null);
  const [requestId, setRequestId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const load = useCallback(() => {
    if (!user) return;
    fetch(apiUrl(`/api/friends/status/${encodeURIComponent(publicId)}`))
      .then(readJson)
      .then((data) => {
        setStatus(data.status);
        setRequestId(data.request_id);
      })
      .catch(() => setStatus(null));
  }, [publicId, user]);

  useEffect(load, [load]);

  const act = async (work: () => Promise<FriendStatus>, message: string) => {
    setBusy(true);
    try {
      const next = await work();
      setStatus(next);
      showToast(message, { tone: 'success' });
      onChange?.(next);
      load();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update this friendship', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const send = () => act(async () => {
    const data = await readJson(await fetch(apiUrl('/api/friends/requests'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user: publicId }),
    }));
    return data.status;
  }, `Friend request sent to ${firstName}.`);

  const respond = (action: 'accept' | 'decline' | 'cancel') => act(async () => {
    await readJson(await fetch(apiUrl(`/api/friends/requests/${requestId}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    }));
    return action === 'accept' ? 'friends' : 'none';
  }, action === 'accept'
    ? `You and ${firstName} are now friends.`
    : action === 'decline' ? 'Request declined.' : 'Request cancelled.');

  const remove = () => act(async () => {
    const response = await fetch(apiUrl(`/api/friends/${encodeURIComponent(publicId)}`), { method: 'DELETE' });
    if (!response.ok) await readJson(response);
    setConfirmRemove(false);
    return 'none';
  }, `Removed ${firstName} from your friends.`);

  if (isLoading) return null;
  if (!user) {
    return (
      <a className="ui-button ui-button--primary" href={`/api/auth/login?returnTo=${encodeURIComponent(`/profile/${publicId}`)}`}>
        <Icon name="plus" size={17} /> Add friend
      </a>
    );
  }
  if (status === null || status === 'self') return null;

  if (status === 'incoming') {
    return (
      <div className="friend-actions">
        <button className="ui-button ui-button--primary" disabled={busy} onClick={() => respond('accept')} type="button">
          Accept friend request
        </button>
        <button className="ui-button ui-button--ghost" disabled={busy} onClick={() => respond('decline')} type="button">
          Decline
        </button>
      </div>
    );
  }

  if (status === 'outgoing') {
    return (
      <button className="ui-button ui-button--ghost" disabled={busy} onClick={() => respond('cancel')} title="Cancel request" type="button">
        <Icon name="clock" size={17} /> Request sent · Cancel
      </button>
    );
  }

  if (status === 'friends') {
    return (
      <>
        <button className="ui-button ui-button--ghost" disabled={busy} onClick={() => setConfirmRemove(true)} type="button">
          <Icon name="users" size={17} /> Friends
        </button>
        <ConfirmDialog
          busy={busy}
          confirmLabel="Remove friend"
          description={`${firstName} will no longer see your friends-only listings, and you won't see theirs. Pending rental requests between you for friends-only items are declined. Accepted rentals still go ahead.`}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={remove}
          open={confirmRemove}
          title={`Remove ${firstName} as a friend?`}
          tone="danger"
        />
      </>
    );
  }

  return (
    <button className="ui-button ui-button--primary" disabled={busy} onClick={send} type="button">
      <Icon name="plus" size={17} /> Add friend
    </button>
  );
}
