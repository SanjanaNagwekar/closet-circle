'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUser } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import {
  formatMoney,
  type ListingDetail,
  MEASUREMENT_FIELDS,
  priceSummary,
  visibilitySummary,
} from '@/lib/listings';
import SiteFooter from '../../components/SiteFooter';
import SiteHeader from '../../components/SiteHeader';
import Avatar from '../../components/ui/Avatar';
import EmptyState from '../../components/ui/EmptyState';
import Icon from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/Skeleton';
import StatusBadge from '../../components/ui/StatusBadge';
import { useToast } from '../../components/ui/Toast';
import RentalDateModal from '../../explore/RentalDateModal';
import { getUIAudience, getUIColors, getUICondition, getUIType } from '../../explore/marketplace';

function memberSince(joinDate?: string | null) {
  if (!joinDate) return '';
  const date = new Date(joinDate.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function FriendsOnlyNote({ children }: { children: React.ReactNode }) {
  return <p className="item-option__note"><Icon name="users" size={15} /> {children}</p>;
}

// The item page: photos, what the viewer can rent or buy, size and fit, and
// the seller. The API only returns options the viewer is allowed to see; a
// listing they may not see is a 404, the same as one that does not exist.
export default function ItemPage({ id }: { id: string }) {
  const { user } = useUser();
  const router = useRouter();
  const { showToast } = useToast();
  const [listing, setListing] = useState<ListingDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [imageIndex, setImageIndex] = useState(0);
  const [isAdding, setIsAdding] = useState(false);
  const [rentalOpen, setRentalOpen] = useState(false);
  const [favorite, setFavorite] = useState(false);

  useEffect(() => {
    setListing(null);
    setNotFound(false);
    setLoadError('');
    fetch(apiUrl(`/api/listings/${encodeURIComponent(id)}`))
      .then(async (response) => {
        if (response.status === 404 || response.status === 400) {
          setNotFound(true);
          return;
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load this listing');
        setListing(data.listing);
        setImageIndex(0);
      })
      .catch((error) => setLoadError(error.message));
  }, [id, user]);

  useEffect(() => {
    if (!user || !listing || listing.viewer.relation === 'owner') return;
    fetch(apiUrl('/api/profile/wishlist'))
      .then((response) => response.json())
      .then((data) => setFavorite(Array.isArray(data.wishlist)
        && data.wishlist.some((item: { post_id: number }) => item.post_id === listing.post_id)))
      .catch(() => setFavorite(false));
  }, [user, listing]);

  const signInHref = `/api/auth/login?returnTo=${encodeURIComponent(`/items/${id}`)}`;

  const addToCart = async (intent: 'purchase' | 'rental', startDate?: string, endDate?: string) => {
    if (!user) {
      router.push(signInHref);
      return false;
    }
    setIsAdding(true);
    try {
      const response = await fetch(apiUrl('/api/profile/cart/items'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: Number(id), intent, startDate, endDate }),
      });
      const data = await response.json();
      showToast(response.ok ? data.message : data.error || 'Could not add this item', {
        tone: response.ok ? 'success' : 'error',
      });
      return response.ok;
    } catch {
      showToast('Could not reach the server. Please try again.', { tone: 'error' });
      return false;
    } finally {
      setIsAdding(false);
    }
  };

  const toggleFavorite = async () => {
    if (!user) {
      router.push(signInHref);
      return;
    }
    const response = await fetch(apiUrl('/api/profile/wishlist'), {
      method: favorite ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ post_id: Number(id) }),
    });
    if (response.ok) {
      setFavorite(!favorite);
      showToast(favorite ? 'Removed from favorites.' : 'Saved to favorites.', { tone: 'success' });
    } else {
      const data = await response.json().catch(() => ({}));
      showToast(data.error || 'Could not update this favorite', { tone: 'error' });
    }
  };

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: listing?.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      showToast('Link copied.', { tone: 'success' });
    } catch {
      // The share sheet was dismissed.
    }
  };

  if (notFound || loadError) {
    return (
      <div className="app-page">
        <SiteHeader />
        <main className="app-page__inner">
          <EmptyState
            action={{ label: 'Explore listings', href: '/explore' }}
            description={loadError || (user
              ? 'This item may have been sold or removed, or it may only be shared with the owner\'s friends.'
              : 'This item may have been sold or removed. If a friend shared it with you, sign in to see it.')}
            title={loadError ? 'We couldn\'t load this listing' : 'This listing isn\'t available'}
          />
          {!user && !loadError ? (
            <p className="item-page__signin"><a href={signInHref}>Sign in</a></p>
          ) : null}
        </main>
        <SiteFooter />
      </div>
    );
  }

  if (!listing) {
    return (
      <div className="app-page">
        <SiteHeader />
        <main aria-busy="true" className="app-page__inner item-page" role="status">
          <span className="ui-visually-hidden">Loading listing…</span>
          <Skeleton className="item-gallery__skeleton" height="auto" rounded="lg" />
          <div style={{ display: 'grid', gap: 14 }}>
            <Skeleton height="2.4rem" width="80%" />
            <Skeleton height="1.2rem" width="40%" />
            <Skeleton height="10rem" rounded="lg" />
          </div>
        </main>
        <SiteFooter />
      </div>
    );
  }

  const isOwner = listing.viewer.relation === 'owner';
  const images = listing.images;
  const condition = getUICondition(listing.item_condition);
  const details = [
    ...getUIAudience(listing.categories),
    ...getUIType(listing.categories),
  ];
  const colors = getUIColors(listing.categories);
  const measurements = MEASUREMENT_FIELDS.filter(({ key }) => listing.measurements[key]);
  const summary = priceSummary(listing);
  const since = memberSince(listing.lister.join_date);
  const rent = listing.rent;
  const sale = listing.sale;

  return (
    <div className="app-page">
      <SiteHeader />
      <main className="app-page__inner">
        <nav aria-label="Breadcrumb" className="item-page__crumbs">
          <Link href="/explore">Explore</Link>
          <Icon name="chevron-right" size={14} />
          <span>{listing.title}</span>
        </nav>

        {isOwner ? (
          <div className="item-owner-bar">
            <div>
              <strong>This is your listing.</strong>{' '}
              <span>
                {listing.sold ? 'Sold. ' : null}
                {visibilitySummary(rent?.visibility ?? 'off', sale?.visibility ?? 'off')}
              </span>
            </div>
            <div className="item-owner-bar__actions">
              {listing.listing_status && listing.listing_status !== 'published'
                ? <StatusBadge status={listing.listing_status} />
                : null}
              <Link className="ui-button ui-button--ghost ui-button--small" href="/profile">
                <Icon name="edit" size={15} /> Edit in my closet
              </Link>
            </div>
          </div>
        ) : null}

        <div className="item-page">
          <section aria-label="Photos" className="item-gallery">
            <div className="item-gallery__main">
              {images.length ? (
                <Image alt={listing.title} fill priority sizes="(max-width: 900px) 100vw, 55vw" src={images[imageIndex]} unoptimized />
              ) : (
                <div className="item-gallery__placeholder"><Icon name="tag" size={36} /></div>
              )}
              {images.length > 1 ? (
                <div className="quick-view__gallery-controls">
                  <button aria-label="Previous photo" onClick={() => setImageIndex((imageIndex - 1 + images.length) % images.length)} type="button">←</button>
                  <span>{imageIndex + 1} / {images.length}</span>
                  <button aria-label="Next photo" onClick={() => setImageIndex((imageIndex + 1) % images.length)} type="button">→</button>
                </div>
              ) : null}
            </div>
            {images.length > 1 ? (
              <div className="item-gallery__thumbs">
                {images.map((image, index) => (
                  <button
                    aria-current={index === imageIndex}
                    aria-label={`Show photo ${index + 1}`}
                    className={index === imageIndex ? 'is-active' : ''}
                    key={image}
                    onClick={() => setImageIndex(index)}
                    type="button"
                  >
                    <Image alt="" height={120} src={image} unoptimized width={96} />
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          <div className="item-info">
            <header className="item-info__header">
              <div>
                <p className="eyebrow">{details.join(' · ') || 'Pre-loved piece'}</p>
                <h1 className="item-info__title">{listing.title}</h1>
                <p className="item-info__meta">{[listing.size && `Size ${listing.size}`, condition].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="item-info__icons">
                {!isOwner ? (
                  <button
                    aria-label={favorite ? 'Remove from favorites' : 'Save to favorites'}
                    aria-pressed={favorite}
                    className="ui-button ui-button--ghost ui-button--icon"
                    onClick={toggleFavorite}
                    type="button"
                  >
                    <svg fill={favorite ? 'currentColor' : 'none'} height="18" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" width="18" aria-hidden="true">
                      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8Z" />
                    </svg>
                  </button>
                ) : null}
                <button aria-label="Share this listing" className="ui-button ui-button--ghost ui-button--icon" onClick={share} type="button">
                  <Icon name="external" size={18} />
                </button>
              </div>
            </header>

            {summary ? <p className="item-info__summary">{summary}</p> : null}

            {rent ? (
              <section aria-labelledby="item-rent" className="ui-panel item-option">
                <div className="item-option__heading">
                  <h2 id="item-rent">Rent</h2>
                  <strong>{formatMoney(rent.price_per_day)}<span>/day</span></strong>
                </div>
                {rent.visibility === 'friends' ? (
                  <FriendsOnlyNote>{isOwner ? 'Only your friends can rent this.' : 'Shared with friends of the owner.'}</FriendsOnlyNote>
                ) : null}
                <dl className="item-option__facts">
                  <div><dt>Rental length</dt><dd>{rent.min_rental_days}–{rent.max_rental_days} days</dd></div>
                  <div><dt>Deposit</dt><dd>{rent.deposit_amount ? `${formatMoney(rent.deposit_amount)}, refundable` : 'None'}</dd></div>
                  <div><dt>Cleaning fee</dt><dd>{rent.cleaning_fee ? formatMoney(rent.cleaning_fee) : 'None'}</dd></div>
                  <div><dt>Handoff</dt><dd>Local pickup and drop-off</dd></div>
                </dl>
                {/* Booking box: Phase 2 replaces this with the availability calendar. */}
                <div className="item-option__booking">
                  {isOwner ? null : listing.viewer.can_rent ? (
                    <button className="ui-button ui-button--primary" disabled={isAdding} onClick={() => setRentalOpen(true)} type="button">
                      <Icon name="calendar" size={17} /> Choose rental dates
                    </button>
                  ) : !user ? (
                    <a className="ui-button ui-button--primary" href={signInHref}>Sign in to rent</a>
                  ) : null}
                  {rent.buffer_days ? (
                    <p className="item-option__hint">The owner keeps {rent.buffer_days} {rent.buffer_days === 1 ? 'day' : 'days'} free after each rental for cleaning.</p>
                  ) : null}
                </div>
              </section>
            ) : null}

            {sale ? (
              <section aria-labelledby="item-sale" className="ui-panel item-option">
                <div className="item-option__heading">
                  <h2 id="item-sale">Buy</h2>
                  <strong>{formatMoney(sale.price)}</strong>
                </div>
                {sale.visibility === 'friends' ? (
                  <FriendsOnlyNote>{isOwner ? 'Only your friends can buy this.' : 'Offered to friends of the owner.'}</FriendsOnlyNote>
                ) : null}
                <p className="item-option__hint">
                  {[sale.local_pickup && 'Local pickup', sale.ships && 'Shipping'].filter(Boolean).join(' or ') || 'Arrange with the seller'}
                </p>
                {isOwner ? null : listing.viewer.can_buy ? (
                  <button className="ui-button ui-button--primary" disabled={isAdding} onClick={() => addToCart('purchase')} type="button">
                    <Icon name="bag" size={17} /> Add to cart
                  </button>
                ) : !user ? (
                  <a className="ui-button ui-button--primary" href={signInHref}>Sign in to buy</a>
                ) : null}
              </section>
            ) : null}

            {!rent && !sale ? (
              <p className="item-option__hint">{isOwner ? 'Rent and sell are both off, so nobody else can see this listing.' : 'Not available right now.'}</p>
            ) : null}

            <section aria-labelledby="item-fit" className="ui-panel item-fit">
              <h2 id="item-fit" className="ui-panel__title">Size and fit</h2>
              <dl className="item-fit__grid">
                <div><dt>Tagged size</dt><dd>{listing.size || 'Not listed'}</dd></div>
                <div><dt>Condition</dt><dd>{condition}</dd></div>
                {colors.length ? <div><dt>Color</dt><dd>{colors.join(', ')}</dd></div> : null}
                {measurements.map(({ key, label }) => (
                  <div key={key}><dt>{label}</dt><dd>{listing.measurements[key]}&Prime;</dd></div>
                ))}
              </dl>
              {listing.fit_notes ? <p className="item-fit__notes">“{listing.fit_notes}”</p> : null}
              {!measurements.length && !listing.fit_notes ? (
                <p className="item-option__hint">The owner hasn&apos;t added measurements yet.</p>
              ) : null}
            </section>

            <section aria-labelledby="item-about" className="item-about">
              <h2 id="item-about" className="ui-panel__title">About this piece</h2>
              <p>{listing.description || 'The owner has not added a description yet.'}</p>
              {listing.retail_value ? <p className="item-option__hint">Retail value {formatMoney(listing.retail_value)}</p> : null}
            </section>

            <Link className="item-seller" href={`/profile/${listing.lister.username}`}>
              <Avatar name={listing.lister.display} seed={listing.lister.username} size="lg" />
              <div>
                <p className="item-seller__eyebrow">{isOwner ? 'Your closet' : 'Listed by'}</p>
                <p className="item-seller__name">{listing.lister.display}</p>
                <p className="item-seller__meta">
                  {[since && `Member since ${since}`, `${listing.lister.listing_count} ${listing.lister.listing_count === 1 ? 'listing' : 'listings'}`]
                    .filter(Boolean).join(' · ')}
                </p>
              </div>
              <Icon name="arrow-right" size={18} />
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />

      {rent && listing.viewer.can_rent ? (
        <RentalDateModal
          isSaving={isAdding}
          maxDays={rent.max_rental_days}
          minDays={rent.min_rental_days}
          onClose={() => setRentalOpen(false)}
          onConfirm={(startDate, endDate) => addToCart('rental', startDate, endDate)}
          open={rentalOpen}
          rate={rent.price_per_day}
          title={listing.title}
        />
      ) : null}
    </div>
  );
}
