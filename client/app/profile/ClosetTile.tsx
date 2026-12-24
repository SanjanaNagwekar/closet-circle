'use client';

import Image from 'next/image';

import { formatMoney, itemHref, type Visibility, visibilitySummary } from '@/lib/listings';
import ActionMenu, { type MenuAction } from '../components/ui/ActionMenu';
import Icon from '../components/ui/Icon';
import StatusBadge from '../components/ui/StatusBadge';
import type { ListingStatus } from './ListingEditorModal';

export interface ClosetListing {
  id: number | string;
  title: string;
  salePrice: number | null;
  rentPrice: number | null;
  rentVisibility: Visibility;
  saleVisibility: Visibility;
  sold?: boolean;
  images: string[];
  sizes?: string[];
  condition?: string;
  status: ListingStatus;
}

const CONDITION_LABELS: Record<string, string> = {
  new: 'New',
  excellent: 'Like new',
  good: 'Good',
  worn: 'Worn',
};

interface ClosetTileProps {
  listing: ClosetListing;
  onEdit: () => void;
  onPublish: () => void;
  onArchive: () => void;
  onDelete: () => void;
}

// One of the owner's own listings: photo with its status and a "⋯" menu,
// then title, details, and what it's offered for.
export default function ClosetTile({ listing, onEdit, onPublish, onArchive, onDelete }: ClosetTileProps) {
  const title = listing.title || 'Untitled draft';
  const status = listing.sold ? 'sold' : listing.status;
  const actions: MenuAction[] = [];
  if (!listing.sold) {
    actions.push({ label: 'Edit listing', icon: 'edit', onSelect: onEdit });
    actions.push({ label: 'View item page', icon: 'external', onSelect: () => { window.location.href = itemHref(listing.id); } });
    if (listing.rentVisibility !== 'off' && listing.status !== 'draft') {
      actions.push({ label: 'Rental calendar', icon: 'calendar', onSelect: () => { window.location.href = `/profile/calendar/${listing.id}`; } });
    }
    if (listing.status === 'published') {
      actions.push({ label: 'Archive', icon: 'archive', onSelect: onArchive });
    } else {
      actions.push({ label: listing.status === 'draft' ? 'Publish' : 'Publish again', icon: 'eye', onSelect: onPublish });
    }
    actions.push({ label: 'Delete', icon: 'trash', tone: 'danger', onSelect: onDelete });
  }

  const details = [listing.sizes?.[0], listing.condition ? CONDITION_LABELS[listing.condition] ?? listing.condition : null]
    .filter(Boolean)
    .join(' · ');
  const renting = listing.rentVisibility !== 'off' && listing.rentPrice !== null;
  const selling = listing.saleVisibility !== 'off' && listing.salePrice !== null;

  return (
    <article className={`closet-tile${status === 'published' ? '' : ' is-muted'}`}>
      <div className="closet-tile__media">
        {listing.images[0] ? (
          <Image alt={title} height={500} src={listing.images[0]} unoptimized width={400} />
        ) : (
          <div className="closet-tile__placeholder"><Icon name="tag" size={28} /></div>
        )}
        {!listing.sold ? (
          <button aria-label={`Edit ${title}`} className="closet-tile__open" onClick={onEdit} type="button" />
        ) : null}
        <div className="closet-tile__status"><StatusBadge status={status} /></div>
        {actions.length ? (
          <div className="closet-tile__menu">
            <ActionMenu actions={actions} label={`Actions for ${title}`} />
          </div>
        ) : null}
      </div>
      <div className="closet-tile__body">
        <h3 className="closet-tile__title" title={title}>{title}</h3>
        {details ? <p className="closet-tile__meta">{details}</p> : null}
        {renting || selling ? (
          <div className="closet-tile__prices">
            {selling ? <span className="closet-tile__price">Buy {formatMoney(listing.salePrice)}</span> : null}
            {renting ? <span className="closet-tile__price">Rent {formatMoney(listing.rentPrice)}/day</span> : null}
          </div>
        ) : null}
        {listing.sold ? null : (
          <p className="closet-tile__visibility">
            <Icon name="eye" size={13} /> {visibilitySummary(listing.rentVisibility, listing.saleVisibility)}
          </p>
        )}
      </div>
    </article>
  );
}
