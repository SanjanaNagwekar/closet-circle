'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useUser } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import type { ListingPage } from '@/lib/listings';
import SiteFooter from '../components/SiteFooter';
import SiteHeader from '../components/SiteHeader';
import EmptyState from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import ProductCard from './ProductCard';
import {
  audienceMap,
  categoryOptions,
  colorOptions,
  colorsMap,
  conditionOptions,
  dbConditionVals,
  genderOptions,
  type Product,
  sizeOptions,
  toProduct,
  typeOptions,
  typesMap,
} from './marketplace';

const PAGE_SIZE = 12;
const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'popular', label: 'Most popular' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
] as const;
type Sort = (typeof SORTS)[number]['value'];

function idsFor(labels: string[], map: { label: string; db_val: number | string }[]) {
  return map.filter((item) => labels.includes(item.label)).map((item) => item.db_val).join(',');
}

// Page numbers to show: the first, the last, and two either side of the
// current page, with gaps marked by null.
function pageWindow(page: number, totalPages: number) {
  const pages = new Set([1, totalPages]);
  for (let offset = -2; offset <= 2; offset += 1) {
    const candidate = page + offset;
    if (candidate >= 1 && candidate <= totalPages) pages.add(candidate);
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);
  return sorted.flatMap((value, index) => (index > 0 && value - sorted[index - 1] > 1 ? [null, value] : [value]));
}

// Explore: filtering, search, and pagination happen on the server, after
// visibility is applied, so the browser only downloads one page at a time.
export default function ExplorePage() {
  const { user } = useUser();
  const [wishlistIds, setWishlistIds] = useState<number[]>([]);
  const [result, setResult] = useState<{ items: Product[]; total: number; totalPages: number } | null>(null);
  const [loadError, setLoadError] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selTypes, setTypes] = useState<string[]>([]);
  const [selCats, setCats] = useState<string[]>([]);
  const [selConds, setConds] = useState<string[]>([]);
  const [selSizes, setSizes] = useState<string[]>([]);
  const [selColors, setColors] = useState<string[]>([]);
  const [selGender, setGender] = useState<string[]>([]);
  const [priceInput, setPrice] = useState<[string, string]>(['', '']);
  const [sort, setSort] = useState<Sort>('newest');
  const [page, setPage] = useState(1);

  // Search after the visitor stops typing.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), sort });
    if (search) params.set('q', search);
    const wantsRent = selCats.includes('For Rent');
    const wantsSale = selCats.includes('For Sale');
    if (wantsRent !== wantsSale) params.set('option', wantsRent ? 'rent' : 'sale');
    const filters: [string, string][] = [
      ['audience', idsFor(selGender, audienceMap)],
      ['types', idsFor(selTypes, typesMap)],
      ['colors', idsFor(selColors, colorsMap)],
      ['conditions', idsFor(selConds, dbConditionVals)],
      ['sizes', selSizes.join(',')],
      ['minPrice', priceInput[0]],
      ['maxPrice', priceInput[1]],
    ];
    for (const [key, value] of filters) if (value) params.set(key, value);
    return params.toString();
  }, [page, sort, search, selCats, selGender, selTypes, selColors, selConds, selSizes, priceInput]);

  useEffect(() => {
    if (!user) return;
    fetch(apiUrl('/api/profile/wishlist'))
      .then((response) => response.json())
      .then((data) => setWishlistIds(Array.isArray(data.wishlist)
        ? data.wishlist.map((item: { post_id: number }) => item.post_id)
        : []))
      .catch(() => setWishlistIds([]));
  }, [user]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    fetch(apiUrl(`/api/listings?${query}`), { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load listings');
        return data as ListingPage;
      })
      .then((data) => setResult({
        items: data.listings.map(toProduct),
        total: data.total,
        totalPages: data.totalPages,
      }))
      .catch((error) => {
        if (error.name !== 'AbortError') setLoadError(error.message);
      });
    return () => controller.abort();
  }, [query]);

  const toggle = (value: string, list: string[], set: React.Dispatch<React.SetStateAction<string[]>>) => {
    set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
    setPage(1);
  };

  const handlePriceChange = (index: 0 | 1, value: string) => {
    if (!/^\d*$/.test(value)) return;
    setPrice(index === 0 ? [value, priceInput[1]] : [priceInput[0], value]);
    setPage(1);
  };

  const clearAll = () => {
    setTypes([]); setCats([]); setConds([]); setSizes([]); setColors([]); setGender([]);
    setPrice(['', '']); setSearchInput(''); setSearch(''); setPage(1);
  };

  const totalPages = result?.totalPages ?? 1;
  const goToPage = (next: number) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <SiteHeader />

      <section className="explore-hero">
        <div className="page-container">
          <p className="eyebrow">The community closet</p>
          <div className="explore-hero__row">
            <h1>Find your next favorite.</h1>
            <p>Shop pre-loved pieces or borrow something special. Filter the circle to find exactly what fits your style.</p>
          </div>
        </div>
      </section>

      <div className="explore-layout page-container">
        <aside className="explore-filters">
          <div className="explore-filters__heading">
            <div><span>Refine</span><h2>Filters</h2></div>
            <button onClick={clearAll} type="button">Clear all</button>
          </div>

          <div className="filter-group">
            <h3>Sort by</h3>
            <select className="w-full border p-2 text-black" onChange={(event) => { setSort(event.target.value as Sort); setPage(1); }} value={sort}>
              {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>

          <div className="filter-group">
            <h3>Shop by</h3>
            {categoryOptions.map((option) => (
              <label className="flex items-center mb-1" key={option}>
                <input checked={selCats.includes(option)} className="mr-2" onChange={() => toggle(option, selCats, setCats)} type="checkbox" /> {option}
              </label>
            ))}
          </div>

          <div className="filter-group">
            <h3>Audience</h3>
            {genderOptions.map((option) => (
              <label className="flex items-center mb-1" key={option}>
                <input checked={selGender.includes(option)} className="mr-2" onChange={() => toggle(option, selGender, setGender)} type="checkbox" /> {option}
              </label>
            ))}
          </div>

          <div className="filter-group">
            <h3>Type</h3>
            {typeOptions.map((option) => (
              <label className="flex items-center mb-1" key={option}>
                <input checked={selTypes.includes(option)} className="mr-2" onChange={() => toggle(option, selTypes, setTypes)} type="checkbox" /> {option}
              </label>
            ))}
          </div>

          <div className="filter-group">
            <h3>Price ($)</h3>
            <div className="flex gap-2 items-center">
              <input aria-label="Minimum price" className="border px-2 w-20" inputMode="numeric" onChange={(event) => handlePriceChange(0, event.target.value)} placeholder="Min" value={priceInput[0]} />
              <span>-</span>
              <input aria-label="Maximum price" className="border px-2 w-20" inputMode="numeric" onChange={(event) => handlePriceChange(1, event.target.value)} placeholder="Max" value={priceInput[1]} />
            </div>
          </div>

          <div className="filter-group">
            <h3>Colors</h3>
            <div className="flex flex-wrap gap-2">
              {colorOptions.map((color) => (
                <button
                  aria-label={color}
                  aria-pressed={selColors.includes(color)}
                  className={`w-6 h-6 rounded-full border-2 ${selColors.includes(color) ? 'ring-2 ring-offset-1 ring-gray-600' : ''}`}
                  key={color}
                  onClick={() => toggle(color, selColors, setColors)}
                  style={{ backgroundColor: color }}
                  type="button"
                />
              ))}
            </div>
          </div>

          <div className="filter-group">
            <h3>Size</h3>
            <div className="flex flex-wrap gap-2">
              {sizeOptions.map((size) => (
                <button
                  aria-pressed={selSizes.includes(size)}
                  className={`px-2 py-1 border text-xs ${selSizes.includes(size) ? 'bg-gray-200' : ''}`}
                  key={size}
                  onClick={() => toggle(size, selSizes, setSizes)}
                  type="button"
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <h3>Condition</h3>
            {conditionOptions.map((option) => (
              <label className="flex items-center mb-1" key={option}>
                <input checked={selConds.includes(option)} className="mr-2" onChange={() => toggle(option, selConds, setConds)} type="checkbox" /> {option}
              </label>
            ))}
          </div>
        </aside>

        <main className="explore-results">
          <div className="explore-results__heading">
            <div>
              <p>Curated from the community</p>
              <h2>{result ? `${result.total} ${result.total === 1 ? 'piece' : 'pieces'}` : 'Loading…'}</h2>
            </div>
            <label className="explore-search">
              <span className="ui-visually-hidden">Search listings</span>
              <input onChange={(event) => setSearchInput(event.target.value)} placeholder="Search titles and descriptions" type="search" value={searchInput} />
            </label>
          </div>

          {loadError ? (
            <EmptyState
              action={{ label: 'Try again', onClick: () => window.location.reload() }}
              description={loadError}
              title="We couldn't load listings"
            />
          ) : !result ? (
            <div aria-busy="true" className="explore-grid" role="status">
              <span className="ui-visually-hidden">Loading listings…</span>
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index}>
                  <Skeleton className="closet-skeleton" height="auto" rounded="lg" />
                  <Skeleton height="1rem" width="65%" />
                </div>
              ))}
            </div>
          ) : result.items.length === 0 ? (
            <EmptyState
              action={{ label: 'Clear filters', onClick: clearAll }}
              description="Try fewer filters or a different search."
              title="Nothing matches yet"
            />
          ) : (
            <div className="explore-grid">
              {result.items.map((product) => (
                <ProductCard initialFav={wishlistIds.includes(product.id)} key={product.id} product={product} />
              ))}
            </div>
          )}

          {result && totalPages > 1 ? (
            <nav aria-label="Pages" className="explore-pagination">
              <button disabled={page === 1} onClick={() => goToPage(page - 1)} type="button">Previous</button>
              {pageWindow(page, totalPages).map((value, index) => (value === null ? (
                <span aria-hidden="true" key={`gap-${index}`}>…</span>
              ) : (
                <button
                  aria-current={value === page ? 'page' : undefined}
                  className={value === page ? 'bg-gray-200' : ''}
                  key={value}
                  onClick={() => goToPage(value)}
                  type="button"
                >
                  {value}
                </button>
              )))}
              <button disabled={page === totalPages} onClick={() => goToPage(page + 1)} type="button">Next</button>
            </nav>
          ) : null}
        </main>
      </div>
      <SiteFooter />
    </div>
  );
}
