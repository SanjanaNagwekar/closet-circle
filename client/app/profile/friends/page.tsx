'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import Avatar from '../../components/ui/Avatar';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import EmptyState from '../../components/ui/EmptyState';
import { SkeletonList } from '../../components/ui/Skeleton';
import Tabs from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import AccountShell from '../AccountShell';

interface Person {
  public_id: string;
  first_name: string;
  last_name: string;
}

interface FriendEntry {
  request_id: number;
  person: Person;
  since: string;
}

interface FriendsResponse {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
}

type View = 'friends' | 'incoming' | 'outgoing';

function fullName(person: Person) {
  return `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() || 'Member';
}

function sinceLabel(timestamp: string, prefix: string) {
  const date = new Date(timestamp.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  return `${prefix} ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

// Mutual friends and friend requests. Friends see each other's friends-only
// listings; a request does nothing until it is accepted.
function FriendsPage() {
  const { showToast } = useToast();
  const [data, setData] = useState<FriendsResponse | null>(null);
  const [view, setView] = useState<View>('friends');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toRemove, setToRemove] = useState<FriendEntry | null>(null);

  const load = useCallback(() => {
    fetch(apiUrl('/api/friends'))
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Could not load your friends');
        setData(body);
      })
      .catch((error) => showToast(error.message, { tone: 'error' }));
  }, [showToast]);

  useEffect(load, [load]);

  // Open the requests tab when someone is waiting for an answer.
  useEffect(() => {
    if (data && data.friends.length === 0 && data.incoming.length > 0) setView('incoming');
  }, [data]);

  const respond = async (entry: FriendEntry, action: 'accept' | 'decline' | 'cancel') => {
    setBusyId(entry.request_id);
    try {
      const response = await fetch(apiUrl(`/api/friends/requests/${entry.request_id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not update this request');
      const name = entry.person.first_name || 'They';
      showToast(
        action === 'accept' ? `You and ${name} are now friends.` : action === 'decline' ? 'Request declined.' : 'Request cancelled.',
        { tone: 'success' },
      );
      load();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not update this request', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const removeFriend = async () => {
    if (!toRemove) return;
    setBusyId(toRemove.request_id);
    try {
      const response = await fetch(apiUrl(`/api/friends/${encodeURIComponent(toRemove.person.public_id)}`), { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'Could not remove this friend');
      }
      showToast(`Removed ${toRemove.person.first_name || 'them'} from your friends.`, { tone: 'success' });
      setToRemove(null);
      load();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not remove this friend', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const entries = data ? data[view] : [];

  return (
    <AccountShell
      active="friends"
      description="Friends are mutual. They can see the listings you share with friends only, and you can see theirs."
      title="Friends"
    >
      <section className="ui-panel">
        <Tabs
          items={[
            { value: 'friends', label: 'Friends', count: data?.friends.length },
            { value: 'incoming', label: 'Requests', count: data?.incoming.length },
            { value: 'outgoing', label: 'Sent', count: data?.outgoing.length },
          ]}
          label="Friends"
          onChange={setView}
          value={view}
          variant="underline"
        />
        <div style={{ marginTop: 22 }}>
          {!data ? (
            <SkeletonList count={3} />
          ) : entries.length === 0 ? (
            <EmptyState
              action={{ label: 'Explore closets', href: '/explore' }}
              description={view === 'friends'
                ? 'Open someone\'s closet from a listing and tap "Add friend". You become friends when they accept.'
                : view === 'incoming'
                  ? 'When someone asks to be your friend, you can accept or decline here.'
                  : 'Requests you send wait here until they are answered.'}
              title={view === 'friends' ? 'No friends yet' : view === 'incoming' ? 'No requests waiting' : 'No requests sent'}
            />
          ) : (
            <div className="ui-list">
              {entries.map((entry) => {
                const name = fullName(entry.person);
                const busy = busyId === entry.request_id;
                return (
                  <article className="person-card" key={entry.request_id}>
                    <Avatar name={name} seed={entry.person.public_id} />
                    <div>
                      <Link className="person-card__name" href={`/profile/${entry.person.public_id}`}>{name}</Link>
                      <div className="person-card__hint">
                        {sinceLabel(entry.since, view === 'friends' ? 'Friends since' : view === 'incoming' ? 'Asked' : 'Sent')}
                      </div>
                    </div>
                    <div className="friend-actions" style={{ marginLeft: 'auto' }}>
                      {view === 'incoming' ? (
                        <>
                          <button className="ui-button ui-button--primary ui-button--small" disabled={busy} onClick={() => respond(entry, 'accept')} type="button">Accept</button>
                          <button className="ui-button ui-button--ghost ui-button--small" disabled={busy} onClick={() => respond(entry, 'decline')} type="button">Decline</button>
                        </>
                      ) : view === 'outgoing' ? (
                        <button className="ui-button ui-button--ghost ui-button--small" disabled={busy} onClick={() => respond(entry, 'cancel')} type="button">Cancel request</button>
                      ) : (
                        <>
                          <Link className="ui-button ui-button--ghost ui-button--small" href={`/profile/${entry.person.public_id}`}>View closet</Link>
                          <button className="ui-button ui-button--ghost ui-button--small" disabled={busy} onClick={() => setToRemove(entry)} type="button">Remove</button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ConfirmDialog
        busy={toRemove !== null && busyId === toRemove.request_id}
        confirmLabel="Remove friend"
        description={toRemove
          ? `${toRemove.person.first_name || 'They'} will no longer see your friends-only listings, and you won't see theirs. Pending rental requests between you for friends-only items are declined. Accepted rentals still go ahead.`
          : undefined}
        onCancel={() => setToRemove(null)}
        onConfirm={removeFriend}
        open={toRemove !== null}
        title={toRemove ? `Remove ${fullName(toRemove.person)}?` : 'Remove friend?'}
        tone="danger"
      />
    </AccountShell>
  );
}

export default withPageAuthRequired(FriendsPage);
