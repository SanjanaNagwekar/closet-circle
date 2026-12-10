import type { ListingCard, Visibility } from '@/lib/listings';

export interface Lister {
  display: string;
  username: string;
}

// A listing card as the grids use it. `rentPrice` and `salePrice` are null
// when that option is hidden from the viewer or turned off.
export interface Product {
  id: number;
  title: string;
  rentPrice: number | null;
  salePrice: number | null;
  rentVisibility: Visibility | null;
  minRentalDays?: number;
  maxRentalDays?: number;
  saleVisibility: Visibility | null;
  type: string[];
  audience: string[];
  colors: string[];
  sizes: string[];
  condition: string;
  description?: string;
  images: string[];
  lister: Lister;
  isOwner?: boolean;
}

export const typeOptions = ['Tops', 'Bottoms', 'Outerwear', 'Dresses', 'Shoes', 'Accessories'];
export const genderOptions = ["Men's", "Women's", 'Kids'];
export const categoryOptions = ['For Rent', 'For Sale'];
export const conditionOptions = ['Brand New', 'Used – Like New', 'Used – Good', 'Used – Fair'];
export const sizeOptions = [
  'XX-Small', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large',
  'XX-Large', '3X-Large', '4X-Large',
];
export const colorOptions = ['Black', 'White', 'Red', 'Blue', 'Green', 'Pink'];

export const audienceMap = [
  { label: "Women's", db_val: 1 },
  { label: "Men's", db_val: 2 },
  { label: 'Kids', db_val: 3 },
];

export const typesMap = typeOptions.map((label, index) => ({ label, db_val: index + 4 }));
export const colorsMap = colorOptions.map((label, index) => ({ label, db_val: index + 10 }));
export const dbConditionVals = [
  { label: 'Brand New', db_val: 'new' },
  { label: 'Used – Like New', db_val: 'excellent' },
  { label: 'Used – Good', db_val: 'good' },
  { label: 'Used – Fair', db_val: 'worn' },
];

export function getUIAudience(dbValues: number[] = []) {
  return audienceMap.filter((item) => dbValues.includes(item.db_val)).map((item) => item.label);
}

export function getUIType(dbValues: number[] = []) {
  return typesMap.filter((item) => dbValues.includes(item.db_val)).map((item) => item.label);
}

export function getUIColors(dbValues: number[] = []) {
  return colorsMap.filter((item) => dbValues.includes(item.db_val)).map((item) => item.label);
}

export function getUICondition(condition: string) {
  return dbConditionVals.find((item) => item.db_val === condition)?.label || 'Not listed';
}

export function toProduct(card: ListingCard): Product {
  return {
    id: card.post_id,
    title: card.title,
    rentPrice: card.rent?.price_per_day ?? null,
    salePrice: card.sale?.price ?? null,
    rentVisibility: card.rent?.visibility ?? null,
    minRentalDays: card.rent?.min_rental_days,
    maxRentalDays: card.rent?.max_rental_days,
    saleVisibility: card.sale?.visibility ?? null,
    type: getUIType(card.categories),
    audience: getUIAudience(card.categories),
    colors: getUIColors(card.categories),
    sizes: card.size ? [card.size] : [],
    condition: getUICondition(card.item_condition),
    description: card.description,
    images: card.images || [],
    lister: {
      display: card.lister?.display ?? 'Unknown',
      username: card.lister?.username ?? 'unknown-user',
    },
    isOwner: card.is_owner,
  };
}
