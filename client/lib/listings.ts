// Shapes returned by the listing API and small helpers for showing them.
// The API sends only the options the viewer is allowed to see: `rent` or
// `sale` is null when that option is hidden from them or turned off.

export type Visibility = 'public' | 'friends' | 'off';
export type ViewerRelation = 'signed_out' | 'stranger' | 'friend' | 'owner';

export interface ListingLister {
  display: string;
  username: string;
  avatarUrl: string | null;
}

export interface RentOption {
  price_per_day: number;
  visibility: Visibility;
}

export interface SaleOption {
  price: number;
  visibility: Visibility;
}

export interface ListingCard {
  post_id: number;
  title: string;
  description?: string;
  size?: string;
  item_condition: string;
  date_posted?: string;
  like_count?: number;
  categories: number[];
  images: string[];
  lister: ListingLister;
  is_owner?: boolean;
  rent: RentOption | null;
  sale: SaleOption | null;
}

export interface ListingDetail {
  post_id: number;
  title: string;
  description: string;
  size: string;
  item_condition: string;
  date_posted: string;
  retail_value: number | null;
  measurements: Record<string, number>;
  fit_notes: string;
  categories: number[];
  images: string[];
  lister: ListingLister & { join_date: string | null; listing_count: number };
  viewer: { relation: ViewerRelation; can_rent: boolean; can_buy: boolean };
  rent: (RentOption & {
    deposit_amount: number | null;
    cleaning_fee: number | null;
    min_rental_days: number;
    max_rental_days: number;
    buffer_days: number;
  }) | null;
  sale: (SaleOption & { local_pickup: boolean; ships: boolean }) | null;
  listing_status?: 'draft' | 'published' | 'archived';
  sold?: boolean;
}

export interface ListingPage {
  listings: ListingCard[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export const MEASUREMENT_FIELDS = [
  { key: 'chest', label: 'Chest' },
  { key: 'waist', label: 'Waist' },
  { key: 'hips', label: 'Hips' },
  { key: 'length', label: 'Length' },
  { key: 'inseam', label: 'Inseam' },
  { key: 'shoulders', label: 'Shoulders' },
  { key: 'sleeve', label: 'Sleeve' },
] as const;

export function formatMoney(amount: number | null | undefined) {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '';
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

// What the viewer can do, for example "Rent $8/day · Buy $45".
export function priceSummary(listing: { rent: { price_per_day: number } | null; sale: { price: number } | null }) {
  return [
    listing.rent ? `Rent ${formatMoney(listing.rent.price_per_day)}/day` : null,
    listing.sale ? `Buy ${formatMoney(listing.sale.price)}` : null,
  ].filter(Boolean).join(' · ');
}

export function visibilityLabel(visibility: Visibility) {
  if (visibility === 'public') return 'public';
  if (visibility === 'friends') return 'friends only';
  return 'off';
}

// Plain-language summary of who sees a listing, for example
// "Rent: friends only · Sell: public".
export function visibilitySummary(rent: Visibility, sale: Visibility) {
  return `Rent: ${visibilityLabel(rent)} · Sell: ${visibilityLabel(sale)}`;
}

export function itemHref(postId: number | string) {
  return `/items/${postId}`;
}
