'use client';

import { useEffect, useState } from 'react';
import { withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { type Visibility, visibilitySummary } from '@/lib/listings';
import Icon from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/Skeleton';
import Tabs from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import AccountShell from '../AccountShell';

const VISIBILITY_TABS = [
  { value: 'public' as const, label: 'Public' },
  { value: 'friends' as const, label: 'Friends only' },
  { value: 'off' as const, label: 'Off' },
];

interface Defaults {
  rent_visibility: Visibility;
  sale_visibility: Visibility;
}

// Account settings. For now: who new listings are shown to by default.
// Each listing can still be changed in the listing editor.
function SettingsPage() {
  const { showToast } = useToast();
  const [saved, setSaved] = useState<Defaults | null>(null);
  const [draft, setDraft] = useState<Defaults | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    fetch(apiUrl('/api/users/me'))
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load your settings');
        setSaved(data.user.listing_defaults);
        setDraft(data.user.listing_defaults);
      })
      .catch((error) => showToast(error.message, { tone: 'error' }));
  }, [showToast]);

  const save = async () => {
    if (!draft) return;
    setIsSaving(true);
    try {
      const response = await fetch(apiUrl('/api/users/me/listing-defaults'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save your settings');
      setSaved(data.listing_defaults);
      showToast('Listing defaults saved.', { tone: 'success' });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save your settings', { tone: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const changed = saved && draft
    && (saved.rent_visibility !== draft.rent_visibility || saved.sale_visibility !== draft.sale_visibility);

  return (
    <AccountShell active="settings" description="Choices that apply across your account." title="Settings">
      <section className="ui-panel" style={{ display: 'grid', gap: 18 }}>
        <div>
          <h2 className="ui-panel__title">Who sees new listings</h2>
          <p className="item-option__hint" style={{ marginTop: 6 }}>
            New listings start with these settings. You can change any listing in its editor, and changing a default never changes existing listings.
          </p>
        </div>
        {!draft ? (
          <Skeleton height="8rem" rounded="lg" />
        ) : (
          <>
            <div className="visibility-choice">
              <div className="visibility-choice__row">
                <strong>Rent</strong>
                <Tabs items={VISIBILITY_TABS} label="Default for renting" onChange={(value) => setDraft({ ...draft, rent_visibility: value })} value={draft.rent_visibility} />
              </div>
              <p className="visibility-choice__help">Public rentals are open to people nearby and your friends. Friends only keeps your calendar to friends.</p>
            </div>
            <div className="visibility-choice">
              <div className="visibility-choice__row">
                <strong>Sell</strong>
                <Tabs items={VISIBILITY_TABS} label="Default for selling" onChange={(value) => setDraft({ ...draft, sale_visibility: value })} value={draft.sale_visibility} />
              </div>
              <p className="visibility-choice__help">Public sales can be bought by anyone on Closet Circle.</p>
            </div>
            <div className="visibility-summary">
              <Icon name="eye" size={16} /> {visibilitySummary(draft.rent_visibility, draft.sale_visibility)}
            </div>
            <div>
              <button className="ui-button ui-button--primary" disabled={!changed || isSaving} onClick={save} type="button">
                {isSaving ? 'Saving…' : 'Save defaults'}
              </button>
            </div>
          </>
        )}
      </section>
    </AccountShell>
  );
}

export default withPageAuthRequired(SettingsPage);
