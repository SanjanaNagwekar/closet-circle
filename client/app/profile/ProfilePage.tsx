'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';
import { useRouter, useSearchParams } from 'next/navigation';

import { apiUrl } from '@/lib/api';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import Icon from '../components/ui/Icon';
import { Skeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import { useToast } from '../components/ui/Toast';
import Avatar from '../components/ui/Avatar';
import AccountShell from './AccountShell';
import ClosetTile, { type ClosetListing } from './ClosetTile';
import ListingEditorModal, {
    emptyListing,
    type ListingDefaults,
    type ListingEditorValues,
    type ListingStatus,
} from './ListingEditorModal';
import type { Visibility } from '@/lib/listings';

interface ClosetProduct extends ClosetListing {
    editor: ListingEditorValues;
}

interface ListingRecord {
    post_id: number;
    title: string;
    sale_price: number | null;
    rent_price_per_day: number | null;
    retail_value: number | null;
    deposit_amount: number | null;
    cleaning_fee: number | null;
    min_rental_days: number;
    max_rental_days: number;
    buffer_days: number;
    rent_visibility: Visibility;
    sale_visibility: Visibility;
    sale_local_pickup: number;
    sale_ships: number;
    measurements: Record<string, number>;
    fit_notes: string | null;
    prohibited_items_confirmed_at: string | null;
    sold?: number;
    images: string[];
    categories: number[];
    size?: string;
    item_condition?: string;
    description?: string;
    listing_status: ListingStatus;
}

function moneyField(value: number | null) {
    return value === null || value === undefined ? '' : String(value);
}
type ClosetFilter = 'all' | 'published' | 'drafts' | 'archived' | 'sold';

const AUDIENCE_CATEGORIES = [
    { label: "Women's", id: 1 },
    { label: "Men's", id: 2 },
    { label: 'Kids', id: 3 },
];
const TYPE_CATEGORIES = [
    { label: 'Tops', id: 4 },
    { label: 'Bottoms', id: 5 },
    { label: 'Outerwear', id: 6 },
    { label: 'Dresses', id: 7 },
    { label: 'Shoes', id: 8 },
    { label: 'Accessories', id: 9 },
];
const COLOR_CATEGORIES = ['black', 'white', 'red', 'blue', 'green', 'pink']
    .map((label, index) => ({ label, id: index + 10 }));
const LISTING_CATEGORIES = [...AUDIENCE_CATEGORIES, ...TYPE_CATEGORIES, ...COLOR_CATEGORIES];

function getDBCategories(type: string, audience: string, colors: string[] = []) {
    return LISTING_CATEGORIES
        .filter(({ label }) => label === type || label === audience || colors.includes(label))
        .map(({ id }) => id);
}

function labelsFor(categoryIds: number[], categories: { label: string; id: number }[]) {
    return categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label);
}

function memberSince(joinDate?: string) {
    if (!joinDate) return '';
    const date = new Date(joinDate.replace(' ', 'T'));
    return Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function matchesFilter(item: ClosetProduct, filter: ClosetFilter) {
    if (filter === 'all') return true;
    if (filter === 'published') return item.status === 'published' && !item.sold;
    if (filter === 'drafts') return item.status === 'draft';
    if (filter === 'archived') return item.status === 'archived' && !item.sold;
    return Boolean(item.sold);
}

// The mobile tab bar's "Sell" tab links to /profile?sell=1, which opens the
// new-listing editor and then clears the query string.
function SellIntent({ onSell }: { onSell: () => void }) {
    const searchParams = useSearchParams();
    const router = useRouter();
    const wantsToSell = searchParams.get('sell') === '1';

    useEffect(() => {
        if (!wantsToSell) return;
        onSell();
        router.replace('/profile', { scroll: false });
    }, [wantsToSell, onSell, router]);

    return null;
}

function listingEditorValues(record: ListingRecord): ListingEditorValues {
    return {
        ...emptyListing(),
        id: record.post_id,
        title: record.title || '',
        type: labelsFor(record.categories, TYPE_CATEGORIES)[0] || 'Tops',
        audience: labelsFor(record.categories, AUDIENCE_CATEGORIES)[0] || "Women's",
        colors: labelsFor(record.categories, COLOR_CATEGORIES),
        size: record.size || 'Medium',
        condition: record.item_condition || 'new',
        description: record.description || '',
        rentVisibility: record.rent_visibility,
        saleVisibility: record.sale_visibility,
        salePrice: moneyField(record.sale_price),
        rentPricePerDay: moneyField(record.rent_price_per_day),
        depositAmount: moneyField(record.deposit_amount),
        cleaningFee: moneyField(record.cleaning_fee),
        minRentalDays: String(record.min_rental_days),
        maxRentalDays: String(record.max_rental_days),
        bufferDays: String(record.buffer_days),
        saleLocalPickup: record.sale_local_pickup === 1,
        saleShips: record.sale_ships === 1,
        retailValue: moneyField(record.retail_value),
        measurements: Object.fromEntries(
            Object.entries(record.measurements || {}).map(([key, value]) => [key, String(value)]),
        ),
        fitNotes: record.fit_notes || '',
        prohibitedItemsConfirmed: Boolean(record.prohibited_items_confirmed_at),
        existingImages: record.images,
        newImages: [],
    };
}

const ProfilePage: React.FC = () => {
    const { user, isLoading } = useUser();
    const router = useRouter();
    const { showToast } = useToast();

    const [profile, setProfile] = useState({ firstName: '', lastName: '', bio: '', publicId: '', joinDate: '' });
    const [closetItems, setClosetItems] = useState<ClosetProduct[]>([]);
    const [isLoadingCloset, setIsLoadingCloset] = useState(true);
    const [friendCount, setFriendCount] = useState(0);
    const [incomingCount, setIncomingCount] = useState(0);
    const [listingDefaults, setListingDefaults] = useState<ListingDefaults | undefined>();
    const [filter, setFilter] = useState<ClosetFilter>('all');
    const [refreshKey, setRefreshKey] = useState(0);

    const [showListingEditor, setShowListingEditor] = useState(false);
    const [editingListing, setEditingListing] = useState<ListingEditorValues | null>(null);
    const [isSavingListing, setIsSavingListing] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<ClosetProduct | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    const openNewListing = useCallback(() => {
        setEditingListing(null);
        setShowListingEditor(true);
    }, []);

    // Account details. A 404 means setup isn't finished yet.
    useEffect(() => {
        if (isLoading || !user) return;
        const newUserCompleted = sessionStorage.getItem('newuser_complete');
        fetch(apiUrl('/api/users/me'))
            .then(async (response) => {
                if (response.status === 404) {
                    if (!newUserCompleted) router.push('/users/new');
                    return;
                }
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load profile');
                setProfile({
                    firstName: data.user.first_name || '',
                    lastName: data.user.last_name || '',
                    bio: data.user.bio || '',
                    publicId: data.user.public_id,
                    joinDate: data.user.join_date || '',
                });
                setListingDefaults(data.user.listing_defaults);
            })
            .catch((error) => console.error('Error:', error));
    }, [user, isLoading, router]);

    useEffect(() => {
        if (!user) return;
        fetch(apiUrl('/api/profile/listings'))
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load listings');
                return data;
            })
            .then((data) => {
                setClosetItems(data.listings.map((p: ListingRecord): ClosetProduct => ({
                    id: p.post_id,
                    title: p.title,
                    salePrice: p.sale_price,
                    rentPrice: p.rent_price_per_day,
                    saleVisibility: p.sale_visibility,
                    rentVisibility: p.rent_visibility,
                    sold: p.sold === 1,
                    images: p.images,
                    sizes: p.size ? [p.size] : [],
                    condition: p.item_condition || 'new',
                    status: p.listing_status,
                    editor: listingEditorValues(p),
                })));
            })
            .catch((error) => showToast(error.message, { tone: 'error' }))
            .finally(() => setIsLoadingCloset(false));
    }, [user, refreshKey, showToast]);

    useEffect(() => {
        if (!user) return;
        fetch(apiUrl('/api/friends'))
            .then((response) => response.json())
            .then((data) => {
                setFriendCount(data.friends?.length ?? 0);
                setIncomingCount(data.incoming?.length ?? 0);
            })
            .catch(console.error);
    }, [user]);

    if (isLoading || !user) return null;

    async function saveListing(listing: ListingEditorValues, status: 'draft' | 'published') {
        const formData = new FormData();
        formData.set('title', listing.title);
        formData.set('salePrice', listing.salePrice);
        formData.set('rentPricePerDay', listing.rentPricePerDay);
        formData.set('retailValue', listing.retailValue);
        formData.set('depositAmount', listing.depositAmount);
        formData.set('cleaningFee', listing.cleaningFee);
        formData.set('minRentalDays', listing.minRentalDays);
        formData.set('maxRentalDays', listing.maxRentalDays);
        formData.set('bufferDays', listing.bufferDays);
        formData.set('rentVisibility', listing.rentVisibility);
        formData.set('saleVisibility', listing.saleVisibility);
        formData.set('saleLocalPickup', String(listing.saleLocalPickup));
        formData.set('saleShips', String(listing.saleShips));
        formData.set('measurements', JSON.stringify(
            Object.fromEntries(Object.entries(listing.measurements).filter(([, value]) => value.trim() !== '')),
        ));
        formData.set('fitNotes', listing.fitNotes);
        formData.set('prohibitedItemsConfirmed', String(listing.prohibitedItemsConfirmed));
        formData.set('itemCondition', listing.condition);
        formData.set('size', listing.size);
        formData.set('description', listing.description);
        formData.set('categories', JSON.stringify(getDBCategories(listing.type, listing.audience, listing.colors)));
        formData.set('existingImages', JSON.stringify(listing.existingImages));
        formData.set('status', status);
        listing.newImages.forEach((image) => formData.append('images', image));

        setIsSavingListing(true);
        try {
            const isEditing = listing.id !== undefined;
            const response = await fetch(
                isEditing ? apiUrl(`/api/profile/listings/${listing.id}`) : apiUrl('/api/profile/listings'),
                { method: isEditing ? 'PUT' : 'POST', body: formData },
            );
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Could not save the listing');
            setShowListingEditor(false);
            setEditingListing(null);
            const declined = result.autoDeclinedCount
                ? ` ${result.autoDeclinedCount} pending ${result.autoDeclinedCount === 1 ? 'request' : 'requests'} from people who can no longer rent it ${result.autoDeclinedCount === 1 ? 'was' : 'were'} declined.`
                : '';
            showToast(`${status === 'published' ? 'Listing published.' : 'Draft saved.'}${declined}`, { tone: 'success' });
            setRefreshKey((current) => current + 1);
        } finally {
            setIsSavingListing(false);
        }
    }

    async function setListingStatus(item: ClosetProduct, status: 'published' | 'archived') {
        try {
            const response = await fetch(apiUrl(`/api/profile/listings/${item.id}/status`), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Could not update the listing');
            showToast(status === 'archived' ? `${item.title} archived.` : `${item.title} published.`, { tone: 'success' });
            setRefreshKey((current) => current + 1);
        } catch (error) {
            showToast(error instanceof Error ? error.message : 'Could not update the listing', { tone: 'error' });
        }
    }

    async function confirmDelete() {
        if (!itemToDelete) return;
        setIsDeleting(true);
        try {
            const response = await fetch(apiUrl(`/api/profile/listings/${itemToDelete.id}`), { method: 'DELETE' });
            if (!response.ok) {
                const result = await response.json().catch(() => ({}));
                throw new Error(result.error || 'Could not delete the listing');
            }
            setClosetItems((current) => current.filter((item) => item.id !== itemToDelete.id));
            showToast('Listing deleted.', { tone: 'success' });
        } catch (error) {
            showToast(error instanceof Error ? error.message : 'Could not delete the listing', { tone: 'error' });
        } finally {
            setIsDeleting(false);
            setItemToDelete(null);
        }
    }

    const fullName = `${profile.firstName} ${profile.lastName}`.trim() || user.name || 'Your profile';
    const counts: Record<ClosetFilter, number> = {
        all: closetItems.length,
        published: closetItems.filter((item) => matchesFilter(item, 'published')).length,
        drafts: closetItems.filter((item) => matchesFilter(item, 'drafts')).length,
        archived: closetItems.filter((item) => matchesFilter(item, 'archived')).length,
        sold: closetItems.filter((item) => matchesFilter(item, 'sold')).length,
    };
    const visibleItems = closetItems.filter((item) => matchesFilter(item, filter));
    const since = memberSince(profile.joinDate);

    return (
        <AccountShell
            active="closet"
            actions={(
                <>
                    {profile.publicId ? (
                        <Link className="ui-button ui-button--ghost" href={`/profile/${profile.publicId}`}>
                            <Icon name="eye" size={17} /> View public profile
                        </Link>
                    ) : null}
                    <button className="ui-button ui-button--primary" onClick={openNewListing} type="button">
                        <Icon name="plus" size={17} /> New listing
                    </button>
                </>
            )}
            description="Everything you've listed, and who can see it."
            title="My closet"
        >
            <Suspense fallback={null}>
                <SellIntent onSell={openNewListing} />
            </Suspense>

            <section className="ui-panel profile-hero">
                <Avatar name={fullName} seed={profile.publicId} size="xl" />
                <div>
                    <h2 className="profile-hero__name">{fullName}</h2>
                    <div className="profile-hero__meta">
                        {since ? <span><Icon name="clock" size={15} /> Member since {since}</span> : null}
                        {user.email ? <span><Icon name="user" size={15} /> {user.email}</span> : null}
                    </div>
                    {profile.bio ? <p className="profile-hero__bio">{profile.bio}</p> : null}
                </div>
                <div />
                <div className="profile-hero__stats">
                    <div className="profile-hero__stat"><strong>{counts.published}</strong><span>Published</span></div>
                    <div className="profile-hero__stat"><strong>{counts.sold}</strong><span>Sold</span></div>
                    <Link className="profile-hero__stat" href="/profile/friends"><strong>{friendCount}</strong><span>Friends</span></Link>
                    <Link className="profile-hero__stat" href="/profile/friends"><strong>{incomingCount}</strong><span>Friend requests</span></Link>
                </div>
            </section>

            <section className="ui-panel">
                <>
                        <div className="closet-toolbar" style={{ marginTop: 0 }}>
                            <Tabs
                                items={[
                                    { value: 'all', label: 'All', count: counts.all },
                                    { value: 'published', label: 'Published', count: counts.published },
                                    { value: 'drafts', label: 'Drafts', count: counts.drafts },
                                    { value: 'archived', label: 'Archived', count: counts.archived },
                                    { value: 'sold', label: 'Sold', count: counts.sold },
                                ]}
                                label="Filter listings"
                                onChange={setFilter}
                                value={filter}
                            />
                        </div>
                        {isLoadingCloset ? (
                            <div aria-busy="true" className="closet-grid" role="status">
                                <span className="ui-visually-hidden">Loading your closet…</span>
                                {Array.from({ length: 4 }, (_, index) => (
                                    <div key={index}>
                                        <Skeleton className="closet-skeleton" height="auto" rounded="lg" />
                                        <Skeleton height="0.95rem" width="70%" />
                                    </div>
                                ))}
                            </div>
                        ) : visibleItems.length === 0 && filter !== 'all' ? (
                            <EmptyState
                                description="Listings you move here will show up in this view."
                                title={`No ${filter} listings`}
                            />
                        ) : (
                            <div className="closet-grid">
                                {visibleItems.map((item) => (
                                    <ClosetTile
                                        key={item.id}
                                        listing={item}
                                        onArchive={() => setListingStatus(item, 'archived')}
                                        onDelete={() => setItemToDelete(item)}
                                        onEdit={() => {
                                            setEditingListing(item.editor);
                                            setShowListingEditor(true);
                                        }}
                                        onPublish={() => setListingStatus(item, 'published')}
                                    />
                                ))}
                                {filter === 'all' || filter === 'drafts' ? (
                                    <button className="closet-add" onClick={openNewListing} type="button">
                                        <span className="closet-add__icon"><Icon name="plus" size={22} /></span>
                                        List an item
                                    </button>
                                ) : null}
                            </div>
                        )}
                    </>
            </section>

            <ListingEditorModal
                defaults={listingDefaults}
                initialListing={editingListing}
                isSaving={isSavingListing}
                onClose={() => {
                    setShowListingEditor(false);
                    setEditingListing(null);
                }}
                onSave={saveListing}
                open={showListingEditor}
            />
            <ConfirmDialog
                busy={isDeleting}
                confirmLabel="Delete listing"
                description={itemToDelete
                    ? `${itemToDelete.title || 'This draft'} will be removed from your closet. This can't be undone.`
                    : undefined}
                onCancel={() => setItemToDelete(null)}
                onConfirm={confirmDelete}
                open={itemToDelete !== null}
                title="Delete this listing?"
                tone="danger"
            />
        </AccountShell>
    );
};

export default withPageAuthRequired(ProfilePage);
