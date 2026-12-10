'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUser } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { formatMoney, itemHref, priceSummary } from '@/lib/listings';
import Avatar from '../components/ui/Avatar';
import Icon from '../components/ui/Icon';
import { useToast } from '../components/ui/Toast';
import RentalDateModal from './RentalDateModal';
import type { Product } from './marketplace';

interface ProductCardProps {
  product: Product;
  /** start filled if true */
  initialFav?: boolean;
  /** called after the favorite is saved, with the new state */
  onFavoriteChange?: (favorite: boolean) => void;
  /** hide the seller pill, for example on that seller's own profile */
  hideLister?: boolean;
}

function loginHref(returnTo: string) {
  return `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}

// A listing in a grid: photo, seller, favorite heart, what the viewer can do
// ("Rent $8/day · Buy $45"), and a quick view that links to the item page.
export default function ProductCard({ product, initialFav = false, onFavoriteChange, hideLister = false }: ProductCardProps) {
  const { user } = useUser();
  const router = useRouter();
  const { showToast } = useToast();
  const [fav, setFav] = useState(initialFav);
  const [open, setOpen] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);
  const [isAdding, setIsAdding] = useState(false);
  const [isUpdatingFavorite, setIsUpdatingFavorite] = useState(false);
  const [rentalModalOpen, setRentalModalOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const quickViewTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => setFav(initialFav), [initialFav]);

  const href = itemHref(product.id);
  const canRent = product.rentPrice !== null && !product.isOwner;
  const canBuy = product.salePrice !== null && !product.isOwner;
  const summary = priceSummary({
    rent: product.rentPrice !== null ? { price_per_day: product.rentPrice } : null,
    sale: product.salePrice !== null ? { price: product.salePrice } : null,
  });
  const friendsOnly = product.rentVisibility === 'friends' || product.saleVisibility === 'friends';

  const closeQuickView = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => quickViewTriggerRef.current?.focus());
  }, []);

  const requireSignIn = () => {
    if (user) return true;
    router.push(loginHref(href));
    return false;
  };

  const addToCart = async (intent: 'purchase' | 'rental', startDate?: string, endDate?: string) => {
    if (!requireSignIn()) return false;
    setIsAdding(true);
    try {
      const response = await fetch(apiUrl('/api/profile/cart/items'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: product.id, intent, startDate, endDate }),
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
    if (!requireSignIn()) return;
    setIsUpdatingFavorite(true);
    try {
      const response = await fetch(apiUrl('/api/profile/wishlist'), {
        method: fav ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ post_id: product.id }),
      });
      if (response.ok) {
        setFav(!fav);
        onFavoriteChange?.(!fav);
      } else {
        const data = await response.json().catch(() => ({}));
        showToast(data.error || 'Could not update this favorite', { tone: 'error' });
      }
    } catch {
      showToast('Could not reach the server. Please try again.', { tone: 'error' });
    } finally {
      setIsUpdatingFavorite(false);
    }
  };

  const startRental = () => {
    if (!requireSignIn()) return;
    setOpen(false);
    setRentalModalOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const handleDialogKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeQuickView();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handleDialogKeys);
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleDialogKeys);
    };
  }, [closeQuickView, open]);

  const images = product.images ?? [];
  const imageCount = images.length;
  const nextImage = () => setImageIndex((imageIndex + 1) % imageCount);
  const previousImage = () => setImageIndex((imageIndex - 1 + imageCount) % imageCount);

  const openQuickView = (event: React.MouseEvent<HTMLButtonElement>) => {
    quickViewTriggerRef.current = event.currentTarget;
    setOpen(true);
  };

  const actions = (variant: 'card' | 'quick-view') => {
    if (!canBuy && !canRent) {
      return product.isOwner
        ? <Link className="marketplace-card__unavailable" href={href}>Your listing</Link>
        : <div className="marketplace-card__unavailable">Unavailable</div>;
    }
    return (
      <>
        {canBuy ? (
          <button
            className={variant === 'card' ? 'marketplace-card__buy' : undefined}
            disabled={isAdding}
            onClick={() => addToCart('purchase')}
            type="button"
          >
            {variant === 'card' ? 'Buy' : `Buy for ${formatMoney(product.salePrice)}`}
          </button>
        ) : null}
        {canRent ? (
          <button
            className={variant === 'card' ? 'marketplace-card__rent' : 'quick-view__rent'}
            disabled={isAdding}
            onClick={startRental}
            type="button"
          >
            {variant === 'card' ? 'Rent' : 'Choose rental dates'}
          </button>
        ) : null}
      </>
    );
  };

  return (
    <article className="marketplace-card">
      {!hideLister && (
        <Link className="marketplace-card__seller" href={`/profile/${product.lister.username}`}>
          <Avatar name={product.lister.display} seed={product.lister.username} size="sm" />
          <span>{product.lister.display}</span>
        </Link>
      )}

      {!product.isOwner ? (
        <button
          aria-label={fav ? `Remove ${product.title} from favorites` : `Add ${product.title} to favorites`}
          className="marketplace-card__favorite"
          disabled={isUpdatingFavorite}
          onClick={toggleFavorite}
          type="button"
        >
          <svg fill={fav ? 'currentColor' : 'none'} height="18" stroke="currentColor" strokeLinecap="round"
               strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="18">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
        </button>
      ) : null}

      <div className="marketplace-card__media">
        <Link aria-label={product.title} href={href} tabIndex={-1}>
          {imageCount ? (
            <Image alt={product.title} className="marketplace-card__image" height={600} src={images[imageIndex]}
                   unoptimized width={600} />
          ) : (
            <div className="marketplace-card__placeholder" />
          )}
        </Link>
        {imageCount > 1 && (
          <>
            <button aria-label="Previous image" className="marketplace-card__nav marketplace-card__nav--prev"
                    onClick={previousImage} type="button">‹</button>
            <button aria-label="Next image" className="marketplace-card__nav marketplace-card__nav--next"
                    onClick={nextImage} type="button">›</button>
          </>
        )}
        {friendsOnly ? <span className="marketplace-card__badge"><Icon name="users" size={13} /> Friends</span> : null}
        <button className="marketplace-card__quick-view" onClick={openQuickView} type="button">
          Quick view <span aria-hidden="true">↗</span>
        </button>
      </div>

      <div className="marketplace-card__body">
        <div className="marketplace-card__title-row">
          <div>
            <h3><Link className="marketplace-card__title-link" href={href}>{product.title}</Link></h3>
            <p>{[product.condition, product.sizes?.[0]].filter(Boolean).join(' · ') || 'Pre-loved piece'}</p>
          </div>
        </div>
        {summary ? <p className="marketplace-card__price">{summary}</p> : null}
        <div className="marketplace-card__actions">{actions('card')}</div>
      </div>

      {open && typeof document !== 'undefined' ? createPortal(
        <div className="quick-view" onMouseDown={(event) => { if (event.currentTarget === event.target) closeQuickView(); }}>
          <section aria-labelledby={`quick-view-title-${product.id}`} aria-modal="true" className="quick-view__dialog"
                   ref={dialogRef} role="dialog">
            <button aria-label="Close quick view" className="quick-view__close" onClick={closeQuickView}
                    ref={closeButtonRef} type="button">
              <span aria-hidden="true">×</span>
            </button>

            <div className="quick-view__media">
              {imageCount ? (
                <Image alt={product.title} className="quick-view__image" height={900} src={images[imageIndex]}
                       unoptimized width={760} />
              ) : <div className="quick-view__placeholder">No image available</div>}
              {imageCount > 1 ? (
                <div className="quick-view__gallery-controls">
                  <button aria-label="Previous image" onClick={previousImage} type="button">←</button>
                  <span>{imageIndex + 1} / {imageCount}</span>
                  <button aria-label="Next image" onClick={nextImage} type="button">→</button>
                </div>
              ) : null}
            </div>

            <div className="quick-view__content">
              <p className="quick-view__eyebrow">Quick view</p>
              <h2 id={`quick-view-title-${product.id}`}>{product.title}</h2>
              {summary ? <p className="quick-view__price">{summary}</p> : null}

              <Link className="quick-view__seller" href={`/profile/${product.lister.username}`}>
                <Avatar name={product.lister.display} seed={product.lister.username} size="sm" />
                <span>Listed by <strong>{product.lister.display}</strong></span>
              </Link>

              <div className="quick-view__facts">
                <div><span>Size</span><strong>{product.sizes.join(', ') || 'Not listed'}</strong></div>
                <div><span>Condition</span><strong>{product.condition || 'Not listed'}</strong></div>
                <div><span>Color</span><strong>{product.colors.join(', ') || 'Not listed'}</strong></div>
                <div><span>Available</span><strong>{[canBuy && 'Buy', canRent && 'Rent'].filter(Boolean).join(' · ') || '—'}</strong></div>
              </div>

              <div className="quick-view__description">
                <h3>About this piece</h3>
                <p>{product.description || 'The seller has not added a description for this piece yet.'}</p>
              </div>

              <div className="quick-view__actions">{actions('quick-view')}</div>
              <Link className="quick-view__details" href={href}>
                See full details, fit, and photos <Icon name="arrow-right" size={16} />
              </Link>
            </div>
          </section>
        </div>,
        document.body,
      ) : null}

      {canRent ? (
        <RentalDateModal
          isSaving={isAdding}
          maxDays={product.maxRentalDays}
          minDays={product.minRentalDays}
          onClose={() => setRentalModalOpen(false)}
          onConfirm={(startDate, endDate) => addToCart('rental', startDate, endDate)}
          open={rentalModalOpen}
          rate={product.rentPrice ?? 0}
          title={product.title}
        />
      ) : null}
    </article>
  );
}
