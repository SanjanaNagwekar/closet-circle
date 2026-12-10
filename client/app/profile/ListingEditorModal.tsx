'use client';

import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';

import { MEASUREMENT_FIELDS, priceSummary, type Visibility, visibilitySummary } from '@/lib/listings';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import Icon from '../components/ui/Icon';
import Modal from '../components/ui/Modal';
import Tabs from '../components/ui/Tabs';

export type ListingStatus = 'draft' | 'published' | 'archived';

export interface ListingEditorValues {
  id?: number | string;
  title: string;
  type: string;
  audience: string;
  colors: string[];
  size: string;
  condition: string;
  description: string;
  rentVisibility: Visibility;
  saleVisibility: Visibility;
  salePrice: string;
  rentPricePerDay: string;
  depositAmount: string;
  cleaningFee: string;
  minRentalDays: string;
  maxRentalDays: string;
  bufferDays: string;
  saleLocalPickup: boolean;
  saleShips: boolean;
  retailValue: string;
  measurements: Record<string, string>;
  fitNotes: string;
  prohibitedItemsConfirmed: boolean;
  existingImages: string[];
  newImages: File[];
}

export interface ListingDefaults {
  rent_visibility: Visibility;
  sale_visibility: Visibility;
}

interface ListingEditorModalProps {
  initialListing?: ListingEditorValues | null;
  // Who new listings are shown to, from Settings.
  defaults?: ListingDefaults;
  isSaving: boolean;
  open: boolean;
  onClose: () => void;
  onSave: (listing: ListingEditorValues, status: 'draft' | 'published') => Promise<void>;
}

const TYPES = ['Tops', 'Bottoms', 'Outerwear', 'Dresses', 'Shoes', 'Accessories'];
const AUDIENCES = ["Women's", "Men's", 'Kids'];
const COLORS = ['black', 'white', 'red', 'blue', 'green', 'pink'];
const SIZES = [
  'XX-Small', 'X-Small', 'Small', 'Medium', 'Large', 'X-Large',
  'XX-Large', '3X-Large', '4X-Large',
];
const CONDITIONS = [
  { label: 'Brand new', value: 'new' },
  { label: 'Used – Like new', value: 'excellent' },
  { label: 'Used – Good', value: 'good' },
  { label: 'Used – Fair', value: 'worn' },
];
const ACCEPTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VISIBILITY_TABS = [
  { value: 'public' as const, label: 'Public' },
  { value: 'friends' as const, label: 'Friends only' },
  { value: 'off' as const, label: 'Off' },
];
const RENT_HELP: Record<Visibility, string> = {
  public: 'Anyone nearby can see the price and request dates, and so can your friends.',
  friends: 'Only your friends see the rental price and can request dates.',
  off: 'Not offered for rent.',
};
const SALE_HELP: Record<Visibility, string> = {
  public: 'Anyone on Closet Circle can buy it.',
  friends: 'Only your friends see that it is for sale.',
  off: 'Not offered for sale.',
};
const MIN_RENTAL_DAYS = 2;

export function emptyListing(defaults?: ListingDefaults): ListingEditorValues {
  return {
    title: '',
    type: 'Tops',
    audience: "Women's",
    colors: [],
    size: 'Medium',
    condition: 'new',
    description: '',
    rentVisibility: defaults?.rent_visibility ?? 'public',
    saleVisibility: defaults?.sale_visibility ?? 'public',
    salePrice: '',
    rentPricePerDay: '',
    depositAmount: '',
    cleaningFee: '',
    minRentalDays: String(MIN_RENTAL_DAYS),
    maxRentalDays: '14',
    bufferDays: '0',
    saleLocalPickup: true,
    saleShips: false,
    retailValue: '',
    measurements: {},
    fitNotes: '',
    prohibitedItemsConfirmed: false,
    existingImages: [],
    newImages: [],
  };
}

function positive(value: string) {
  return value.trim() !== '' && Number(value) > 0;
}

function validateForPublishing(listing: ListingEditorValues): Record<string, string> {
  const errors: Record<string, string> = {};
  const renting = listing.rentVisibility !== 'off';
  const selling = listing.saleVisibility !== 'off';
  if (!listing.title.trim()) errors.title = 'Add a title';
  if (!listing.description.trim()) errors.description = 'Add a description';
  if (listing.colors.length === 0) errors.colors = 'Choose at least one color';
  if (listing.existingImages.length + listing.newImages.length === 0) errors.images = 'Add at least one photo';
  if (!renting && !selling) errors.visibility = 'Offer it for rent, for sale, or both';
  if (selling && !positive(listing.salePrice)) errors.salePrice = 'Enter a sale price';
  if (selling && !listing.saleLocalPickup && !listing.saleShips) errors.fulfilment = 'Choose pickup, shipping, or both';
  if (renting && !positive(listing.rentPricePerDay)) errors.rentPricePerDay = 'Enter a daily price';
  const minDays = Number(listing.minRentalDays);
  const maxDays = Number(listing.maxRentalDays);
  if (renting && (!Number.isInteger(minDays) || minDays < MIN_RENTAL_DAYS)) {
    errors.minRentalDays = `At least ${MIN_RENTAL_DAYS} days, for pickup and return`;
  }
  if (renting && (!Number.isInteger(maxDays) || maxDays < minDays || maxDays > 60)) {
    errors.maxRentalDays = 'Between the minimum and 60 days';
  }
  if (!listing.prohibitedItemsConfirmed) errors.prohibited = 'Confirm this item is allowed on Closet Circle';
  return errors;
}

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="ui-field">
      {label}
      {children}
      {error ? <span className="ui-field__error">{error}</span> : hint ? <span className="ui-field__hint">{hint}</span> : null}
    </label>
  );
}

export default function ListingEditorModal({
  initialListing,
  defaults,
  isSaving,
  open,
  onClose,
  onSave,
}: ListingEditorModalProps) {
  const [listing, setListing] = useState<ListingEditorValues>(() => emptyListing(defaults));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  // Whether anything has been changed since the editor opened.
  const touchedRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    touchedRef.current = false;
    setListing(initialListing ? { ...initialListing, newImages: [] } : emptyListing());
    setErrors({});
    setSubmitError('');
    setConfirmDiscard(false);
  }, [initialListing, open]);

  // Defaults can load after the editor opens. They must never replace work
  // that has already been started.
  useEffect(() => {
    if (!open || initialListing || !defaults || touchedRef.current) return;
    setListing((current) => ({
      ...current,
      rentVisibility: defaults.rent_visibility,
      saleVisibility: defaults.sale_visibility,
    }));
  }, [initialListing, defaults, open]);

  const requestClose = () => {
    if (touchedRef.current) setConfirmDiscard(true);
    else onClose();
  };

  const newImagePreviews = useMemo(
    () => listing.newImages.map((file) => URL.createObjectURL(file)),
    [listing.newImages],
  );
  useEffect(() => () => newImagePreviews.forEach((url) => URL.revokeObjectURL(url)), [newImagePreviews]);

  const update = <K extends keyof ListingEditorValues>(field: K, value: ListingEditorValues[K]) => {
    touchedRef.current = true;
    setListing((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: '' }));
  };

  const handleImages = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files || []);
    const slots = 5 - listing.existingImages.length - listing.newImages.length;
    if (selected.some((file) => !ACCEPTED_IMAGE_TYPES.has(file.type) || file.size > 5 * 1024 * 1024)) {
      setErrors((current) => ({ ...current, images: 'Photos must be JPEG, PNG, or WebP and 5 MB or smaller' }));
    } else {
      update('newImages', [...listing.newImages, ...selected.slice(0, slots)]);
      if (selected.length > slots) {
        setErrors((current) => ({ ...current, images: 'A listing can have up to five photos' }));
      }
    }
    event.target.value = '';
  };

  const submit = async (status: 'draft' | 'published') => {
    const nextErrors = status === 'published' ? validateForPublishing(listing) : {};
    if (Object.values(nextErrors).some(Boolean)) {
      setErrors(nextErrors);
      const messages = Object.values(nextErrors).filter(Boolean);
      setSubmitError(`Before you publish: ${messages.join('. ')}. You can also save a draft for later.`);
      // Bring the first problem into view; the form is longer than the screen.
      window.requestAnimationFrame(() => {
        formRef.current?.querySelector('.ui-field__error')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      return;
    }
    setSubmitError('');
    try {
      await onSave(listing, status);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Could not save the listing');
    }
  };

  const renting = listing.rentVisibility !== 'off';
  const selling = listing.saleVisibility !== 'off';
  const isEditing = Boolean(initialListing?.id);
  const preview = priceSummary({
    rent: renting && positive(listing.rentPricePerDay) ? { price_per_day: Number(listing.rentPricePerDay) } : null,
    sale: selling && positive(listing.salePrice) ? { price: Number(listing.salePrice) } : null,
  });

  return (
    <>
    <Modal
      description="Save an unfinished draft any time. Publishing checks that everything a renter or buyer needs is filled in."
      dismissible={!isSaving}
      footer={(
        <>
          <button className="ui-button ui-button--ghost" disabled={isSaving} onClick={requestClose} type="button">Cancel</button>
          <button className="ui-button ui-button--ghost" disabled={isSaving} onClick={() => submit('draft')} type="button">Save draft</button>
          <button className="ui-button ui-button--primary" disabled={isSaving} onClick={() => submit('published')} type="button">
            {isSaving ? 'Saving…' : isEditing ? 'Save and publish' : 'Publish listing'}
          </button>
        </>
      )}
      onClose={requestClose}
      open={open}
      size="lg"
      title={isEditing ? 'Edit listing' : 'Create a listing'}
    >
      <form className="listing-editor" ref={formRef} onSubmit={(event) => event.preventDefault()}>
        <section className="listing-editor__section">
          <h3>Photos</h3>
          <p>Show the actual item, including any flaws. Up to five JPEG, PNG, or WebP photos, 5 MB each.</p>
          <input accept="image/jpeg,image/png,image/webp" className="ui-file-input" aria-label="Add photos" multiple onChange={handleImages} type="file" />
          {errors.images ? <span className="ui-field__error">{errors.images}</span> : null}
          {listing.existingImages.length + newImagePreviews.length > 0 ? (
            <div className="listing-editor__photos">
              {listing.existingImages.map((url) => (
                <div className="listing-editor__photo" key={url}>
                  <Image alt="" height={160} src={url} unoptimized width={160} />
                  <button aria-label="Remove photo" onClick={() => update('existingImages', listing.existingImages.filter((item) => item !== url))} type="button">×</button>
                </div>
              ))}
              {newImagePreviews.map((url, index) => (
                <div className="listing-editor__photo" key={url}>
                  <Image alt="" height={160} src={url} unoptimized width={160} />
                  <button aria-label="Remove photo" onClick={() => update('newImages', listing.newImages.filter((_, fileIndex) => fileIndex !== index))} type="button">×</button>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section className="listing-editor__section">
          <h3>Details</h3>
          <Field error={errors.title} label="Title">
            <input maxLength={50} onChange={(event) => update('title', event.target.value)} placeholder="Vintage denim jacket" value={listing.title} />
          </Field>
          <div className="listing-editor__grid">
            <Field label="Item type">
              <select onChange={(event) => update('type', event.target.value)} value={listing.type}>
                {TYPES.map((type) => <option key={type}>{type}</option>)}
              </select>
            </Field>
            <Field label="Audience">
              <select onChange={(event) => update('audience', event.target.value)} value={listing.audience}>
                {AUDIENCES.map((audience) => <option key={audience}>{audience}</option>)}
              </select>
            </Field>
            <Field label="Tagged size">
              <select onChange={(event) => update('size', event.target.value)} value={listing.size}>
                {SIZES.map((size) => <option key={size}>{size}</option>)}
              </select>
            </Field>
            <Field label="Condition">
              <select onChange={(event) => update('condition', event.target.value)} value={listing.condition}>
                {CONDITIONS.map((condition) => <option key={condition.value} value={condition.value}>{condition.label}</option>)}
              </select>
            </Field>
          </div>
          <div className="ui-field">
            Colors
            <div className="listing-editor__colors">
              {COLORS.map((color) => {
                const selected = listing.colors.includes(color);
                return (
                  <button
                    aria-pressed={selected}
                    key={color}
                    onClick={() => update('colors', selected ? listing.colors.filter((item) => item !== color) : [...listing.colors, color])}
                    type="button"
                  >
                    {color}
                  </button>
                );
              })}
            </div>
            {errors.colors ? <span className="ui-field__error">{errors.colors}</span> : null}
          </div>
          <Field error={errors.description} hint={`${listing.description.length}/500 · Describe the material, fit, and any flaws.`} label="Description">
            <textarea maxLength={500} onChange={(event) => update('description', event.target.value)} value={listing.description} />
          </Field>
        </section>

        <section className="listing-editor__section">
          <h3>Who can rent and buy it</h3>
          <p>Choose separately for renting and selling. You can change this any time; accepted rentals and sales always go ahead.</p>
          <div className="visibility-choice">
            <div className="visibility-choice__row">
              <strong>Rent</strong>
              <Tabs items={VISIBILITY_TABS} label="Who can rent it" onChange={(value) => update('rentVisibility', value)} value={listing.rentVisibility} />
            </div>
            <p className="visibility-choice__help">{RENT_HELP[listing.rentVisibility]}</p>
          </div>
          <div className="visibility-choice">
            <div className="visibility-choice__row">
              <strong>Sell</strong>
              <Tabs items={VISIBILITY_TABS} label="Who can buy it" onChange={(value) => update('saleVisibility', value)} value={listing.saleVisibility} />
            </div>
            <p className="visibility-choice__help">{SALE_HELP[listing.saleVisibility]}</p>
          </div>
          <div className="visibility-summary">
            <Icon name="eye" size={16} /> {visibilitySummary(listing.rentVisibility, listing.saleVisibility)}
            {preview ? <span style={{ marginLeft: 'auto', fontWeight: 600 }}>{preview}</span> : null}
          </div>
          {errors.visibility ? <span className="ui-field__error">{errors.visibility}</span> : null}
          {initialListing?.id ? (
            <p className="visibility-choice__help">
              Pending rental requests from people who can no longer see the rental are declined when you save.
            </p>
          ) : null}
        </section>

        {selling ? (
          <section className="listing-editor__section">
            <h3>Selling</h3>
            <div className="listing-editor__grid">
              <Field error={errors.salePrice} label="Sale price ($)">
                <input inputMode="decimal" min="0.01" onChange={(event) => update('salePrice', event.target.value)} placeholder="45" step="0.01" type="number" value={listing.salePrice} />
              </Field>
            </div>
            <label className="ui-check">
              <input checked={listing.saleLocalPickup} onChange={(event) => update('saleLocalPickup', event.target.checked)} type="checkbox" />
              Local pickup
            </label>
            <label className="ui-check">
              <input checked={listing.saleShips} onChange={(event) => update('saleShips', event.target.checked)} type="checkbox" />
              I can ship it
            </label>
            {errors.fulfilment ? <span className="ui-field__error">{errors.fulfilment}</span> : null}
          </section>
        ) : null}

        {renting ? (
          <section className="listing-editor__section">
            <h3>Renting</h3>
            <p>Rentals are local, with in-person pickup and return. Every rental is at least {MIN_RENTAL_DAYS} days.</p>
            <div className="listing-editor__grid">
              <Field error={errors.rentPricePerDay} label="Price per day ($)">
                <input inputMode="decimal" min="0.01" onChange={(event) => update('rentPricePerDay', event.target.value)} placeholder="8" step="0.01" type="number" value={listing.rentPricePerDay} />
              </Field>
              <Field hint="Optional, refundable" label="Deposit ($)">
                <input inputMode="decimal" min="0" onChange={(event) => update('depositAmount', event.target.value)} step="0.01" type="number" value={listing.depositAmount} />
              </Field>
              <Field hint="Optional, per rental" label="Cleaning fee ($)">
                <input inputMode="decimal" min="0" onChange={(event) => update('cleaningFee', event.target.value)} step="0.01" type="number" value={listing.cleaningFee} />
              </Field>
            </div>
            <div className="listing-editor__grid">
              <Field error={errors.minRentalDays} label="Minimum days">
                <input min={MIN_RENTAL_DAYS} onChange={(event) => update('minRentalDays', event.target.value)} step="1" type="number" value={listing.minRentalDays} />
              </Field>
              <Field error={errors.maxRentalDays} label="Maximum days">
                <input max={60} min={MIN_RENTAL_DAYS} onChange={(event) => update('maxRentalDays', event.target.value)} step="1" type="number" value={listing.maxRentalDays} />
              </Field>
              <Field hint="Unavailable after each rental, for cleaning" label="Buffer days">
                <input max={14} min={0} onChange={(event) => update('bufferDays', event.target.value)} step="1" type="number" value={listing.bufferDays} />
              </Field>
            </div>
          </section>
        ) : null}

        <section className="listing-editor__section">
          <h3>Size and fit</h3>
          <p>Measurements in inches, taken flat. Add whichever apply.</p>
          <div className="listing-editor__grid">
            {MEASUREMENT_FIELDS.map(({ key, label }) => (
              <Field key={key} label={label}>
                <input
                  inputMode="decimal"
                  min="0"
                  onChange={(event) => update('measurements', { ...listing.measurements, [key]: event.target.value })}
                  step="0.1"
                  type="number"
                  value={listing.measurements[key] ?? ''}
                />
              </Field>
            ))}
          </div>
          <Field hint={'For example: I\'m 5\'6", usually a medium, and it fits a little loose.'} label="Fit notes">
            <textarea maxLength={300} onChange={(event) => update('fitNotes', event.target.value)} style={{ minHeight: 80 }} value={listing.fitNotes} />
          </Field>
          <div className="listing-editor__grid">
            <Field hint="Used for price suggestions and as the most a renter can owe if it is lost" label="Retail value ($)">
              <input inputMode="decimal" min="0" onChange={(event) => update('retailValue', event.target.value)} step="0.01" type="number" value={listing.retailValue} />
            </Field>
          </div>
        </section>

        <section className="listing-editor__section">
          <h3>Listing standards</h3>
          <details>
            <summary className="ui-field__hint" style={{ cursor: 'pointer' }}>What can&apos;t be listed</summary>
            <ul className="item-option__hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              <li>Counterfeit or replica items, and anything you don&apos;t have the right to sell or rent.</li>
              <li>For rent: undergarments, swimwear, shapewear, socks, and other intimate items.</li>
              <li>For sale: used undergarments, and swimwear without a hygienic liner.</li>
              <li>Recalled or hazardous items, and anything that isn&apos;t clothing, shoes, or accessories.</li>
            </ul>
          </details>
          <label className="ui-check">
            <input checked={listing.prohibitedItemsConfirmed} onChange={(event) => update('prohibitedItemsConfirmed', event.target.checked)} type="checkbox" />
            This item isn&apos;t prohibited, the photos show the actual item, and I&apos;ve described any flaws.
          </label>
          {errors.prohibited ? <span className="ui-field__error">{errors.prohibited}</span> : null}
        </section>

        {submitError ? <p className="listing-editor__error" role="alert">{submitError}</p> : null}
      </form>
    </Modal>
    <ConfirmDialog
      cancelLabel="Keep editing"
      confirmLabel="Discard changes"
      description="What you've entered since opening this listing will be lost. Save a draft to keep it."
      onCancel={() => setConfirmDiscard(false)}
      onConfirm={() => {
        setConfirmDiscard(false);
        onClose();
      }}
      open={open && confirmDiscard}
      title="Discard your changes?"
      tone="danger"
    />
    </>
  );
}
