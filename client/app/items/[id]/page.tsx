import type { Metadata } from 'next';

import { formatMoney, type ListingDetail, priceSummary } from '@/lib/listings';
import { getApiBaseUrl, getAppBaseUrl } from '@/lib/server-api';
import ItemPage from './ItemPage';

type ItemPageProps = {
  params: Promise<{ id: string }>;
};

const SITE_NAME = 'Closet Circle';
const CONDITION_LABELS: Record<string, string> = {
  new: 'Brand new',
  excellent: 'Like new',
  good: 'Good condition',
  worn: 'Well worn',
};

// Link previews are built from what a signed-out visitor may see, so a
// friends-only listing never shows its photo, title, or price in a preview
// shared outside the app.
async function loadPublicListing(id: string): Promise<ListingDetail | null> {
  if (!/^\d+$/.test(id)) return null;
  try {
    const response = await fetch(new URL(`/api/listings/${id}`, getApiBaseUrl()), {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.listing ?? null;
  } catch {
    return null;
  }
}

function truncate(text: string, length: number) {
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

export async function generateMetadata({ params }: ItemPageProps): Promise<Metadata> {
  const { id } = await params;
  const base = getAppBaseUrl();
  const url = new URL(`/items/${id}`, base).toString();
  const listing = await loadPublicListing(id);

  if (!listing) {
    const title = `A listing on ${SITE_NAME}`;
    const description = 'Rent and buy pre-loved clothing from friends and neighbors. Sign in to see items shared with you.';
    return {
      title,
      description,
      robots: { index: false },
      openGraph: { type: 'website', siteName: SITE_NAME, title, description, url },
      twitter: { card: 'summary', title, description },
    };
  }

  const summary = priceSummary(listing);
  const facts = [
    summary,
    listing.size ? `Size ${listing.size}` : null,
    CONDITION_LABELS[listing.item_condition] ?? null,
  ].filter(Boolean).join(' · ');
  const description = truncate([facts, listing.description].filter(Boolean).join('. '), 200);
  const image = listing.images[0] ? new URL(listing.images[0], base).toString() : undefined;
  const title = `${listing.title}${listing.sale ? ` · ${formatMoney(listing.sale.price)}` : ''}`;

  return {
    title: `${listing.title} | ${SITE_NAME}`,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      url,
      images: image ? [{ url: image, alt: listing.title }] : undefined,
    },
    twitter: {
      card: image ? 'summary_large_image' : 'summary',
      title,
      description,
      images: image ? [image] : undefined,
    },
  };
}

export default async function Page({ params }: ItemPageProps) {
  const { id } = await params;
  return <ItemPage id={id} />;
}
