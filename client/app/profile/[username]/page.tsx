'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useUser } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import SiteFooter from '../../components/SiteFooter';
import SiteHeader from '../../components/SiteHeader';
import Avatar from '../../components/ui/Avatar';
import EmptyState from '../../components/ui/EmptyState';
import Icon from '../../components/ui/Icon';
import { Skeleton } from '../../components/ui/Skeleton';
import Tabs from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/Toast';
import { ProductCard, Product, avatar } from '../../explore/ExplorePage';
import {
    getUIAudience,
    getUIColors,
    getUICondition,
    getUIType,
    type MarketplacePost,
} from '../../explore/marketplace';

type Filter = 'all' | 'rent' | 'sale';
type Sort = 'newest' | 'price-asc' | 'price-desc';

interface PublicUser {
    public_id: string;
    first_name: string;
    last_name: string;
    bio?: string;
    join_date?: string;
}

function memberSince(joinDate?: string) {
    if (!joinDate) return '';
    const date = new Date(joinDate.replace(' ', 'T'));
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

// A member's public closet: who they are, follow, and what they offer.
export default function PublicProfilePage() {
    const { user } = useUser();
    const { showToast } = useToast();
    const params = useParams();
    const rawParam = Array.isArray(params.username) ? params.username[0] : params.username || '';
    const publicId = decodeURIComponent(rawParam);

    const [member, setMember] = useState<PublicUser | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [items, setItems] = useState<Product[]>([]);
    const [isLoadingItems, setIsLoadingItems] = useState(true);
    const [followerIds, setFollowerIds] = useState<string[]>([]);
    const [viewerPublicId, setViewerPublicId] = useState<string | null>(null);
    const [isFollowBusy, setIsFollowBusy] = useState(false);
    const [filter, setFilter] = useState<Filter>('all');
    const [sort, setSort] = useState<Sort>('newest');

    useEffect(() => {
        fetch(apiUrl(`/api/users/${encodeURIComponent(publicId)}`))
            .then(async (response) => {
                if (response.status === 404) {
                    setNotFound(true);
                    return;
                }
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load profile');
                setMember(data.user);
            })
            .catch(console.error);
    }, [publicId]);

    useEffect(() => {
        setIsLoadingItems(true);
        fetch(apiUrl(`/api/profile/posts?user=${encodeURIComponent(publicId)}`))
            .then((response) => response.json())
            .then((data) => setItems((data.posts || []).map((post: MarketplacePost): Product => ({
                id: post.post_id,
                title: post.title,
                price: post.price ?? 0,
                forSale: post.sflag === 1,
                forRent: post.bflag === 1,
                sold: false,
                type: getUIType(post.categories),
                audience: getUIAudience(post.categories),
                colors: getUIColors(post.categories),
                sizes: post.size ? [post.size] : [],
                condition: getUICondition(post.item_condition),
                description: post.description,
                images: post.images || [],
                lister: {
                    display: post.lister?.display ?? '',
                    username: post.lister?.username ?? publicId,
                    avatarUrl: post.lister?.avatarUrl ?? avatar(post.lister?.display ?? ''),
                },
            }))))
            .catch(console.error)
            .finally(() => setIsLoadingItems(false));
    }, [publicId]);

    useEffect(() => {
        fetch(apiUrl(`/api/profile/followers?user=${encodeURIComponent(publicId)}`))
            .then((response) => response.json())
            .then((data) => setFollowerIds((data.followers || []).map((f: { public_id: string }) => f.public_id)))
            .catch(console.error);
    }, [publicId]);

    useEffect(() => {
        if (!user) return;
        fetch(apiUrl('/api/users/me'))
            .then((response) => (response.ok ? response.json() : null))
            .then((data) => setViewerPublicId(data?.user?.public_id ?? null))
            .catch(console.error);
    }, [user]);

    const isOwnProfile = viewerPublicId === publicId;
    const isFollowing = viewerPublicId !== null && followerIds.includes(viewerPublicId);

    const toggleFollow = async () => {
        if (!viewerPublicId) return;
        setIsFollowBusy(true);
        try {
            const response = await fetch(apiUrl(isFollowing ? '/api/profile/remove-friend' : '/api/profile/add-friend'), {
                method: isFollowing ? 'DELETE' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user: publicId }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'Could not update follow');
            setFollowerIds((current) => (isFollowing
                ? current.filter((id) => id !== viewerPublicId)
                : [...current, viewerPublicId]));
        } catch (error) {
            showToast(error instanceof Error ? error.message : 'Could not update follow', { tone: 'error' });
        } finally {
            setIsFollowBusy(false);
        }
    };

    const visible = useMemo(() => items
        .filter((item) => filter === 'all' || (filter === 'rent' ? item.forRent : item.forSale))
        .sort((a, b) => {
            if (sort === 'price-asc') return a.price - b.price;
            if (sort === 'price-desc') return b.price - a.price;
            return Number(b.id) - Number(a.id);
        }), [items, filter, sort]);

    const name = member ? `${member.first_name} ${member.last_name}`.trim() : '';
    const since = memberSince(member?.join_date);
    const rentCount = items.filter((item) => item.forRent).length;
    const saleCount = items.filter((item) => item.forSale).length;

    if (notFound) {
        return (
            <div className="app-page">
                <SiteHeader />
                <main className="app-page__inner">
                    <EmptyState
                        action={{ label: 'Explore listings', href: '/explore' }}
                        description="This profile may have been removed, or the link may be wrong."
                        title="We couldn't find this closet"
                    />
                </main>
                <SiteFooter />
            </div>
        );
    }

    return (
        <div className="app-page">
            <SiteHeader />
            <main className="app-page__inner" style={{ display: 'grid', gap: 24 }}>
                <section className="ui-panel profile-hero">
                    {member ? <Avatar name={name} seed={publicId} size="xl" /> : <Skeleton height={104} rounded="full" width={104} />}
                    <div>
                        <p className="eyebrow" style={{ margin: '0 0 6px' }}>Closet</p>
                        {member ? <h1 className="profile-hero__name">{name}</h1> : <Skeleton height="2rem" width={220} />}
                        <div className="profile-hero__meta">
                            {since ? <span><Icon name="clock" size={15} /> Member since {since}</span> : null}
                        </div>
                        {member?.bio ? <p className="profile-hero__bio">{member.bio}</p> : null}
                    </div>
                    <div className="profile-hero__actions">
                        {isOwnProfile ? (
                            <Link className="ui-button ui-button--ghost" href="/profile">
                                <Icon name="edit" size={17} /> Manage my closet
                            </Link>
                        ) : user ? (
                            <button
                                className={`ui-button ${isFollowing ? 'ui-button--ghost' : 'ui-button--primary'}`}
                                disabled={isFollowBusy || !viewerPublicId}
                                onClick={toggleFollow}
                                type="button"
                            >
                                {isFollowing ? 'Following' : <><Icon name="plus" size={17} /> Follow</>}
                            </button>
                        ) : (
                            <a className="ui-button ui-button--primary" href={`/api/auth/login?returnTo=/profile/${publicId}`}>
                                <Icon name="plus" size={17} /> Follow
                            </a>
                        )}
                    </div>
                    <div className="profile-hero__stats">
                        <div className="profile-hero__stat"><strong>{items.length}</strong><span>Listings</span></div>
                        <div className="profile-hero__stat"><strong>{rentCount}</strong><span>To rent</span></div>
                        <div className="profile-hero__stat"><strong>{saleCount}</strong><span>For sale</span></div>
                        <div className="profile-hero__stat"><strong>{followerIds.length}</strong><span>Followers</span></div>
                    </div>
                </section>

                <section>
                    <div className="closet-toolbar" style={{ marginTop: 0 }}>
                        <Tabs
                            items={[
                                { value: 'all', label: 'All', count: items.length },
                                { value: 'rent', label: 'To rent', count: rentCount },
                                { value: 'sale', label: 'For sale', count: saleCount },
                            ]}
                            label="Filter listings"
                            onChange={setFilter}
                            value={filter}
                        />
                        <label className="ui-select">
                            <span className="ui-visually-hidden">Sort listings</span>
                            <select onChange={(event) => setSort(event.target.value as Sort)} value={sort}>
                                <option value="newest">Newest first</option>
                                <option value="price-asc">Price: low to high</option>
                                <option value="price-desc">Price: high to low</option>
                            </select>
                        </label>
                    </div>

                    {isLoadingItems ? (
                        <div aria-busy="true" className="explore-grid" role="status">
                            <span className="ui-visually-hidden">Loading listings…</span>
                            {Array.from({ length: 3 }, (_, index) => (
                                <div key={index}>
                                    <Skeleton className="closet-skeleton" height="auto" rounded="lg" />
                                    <Skeleton height="1rem" width="65%" />
                                </div>
                            ))}
                        </div>
                    ) : visible.length === 0 ? (
                        <EmptyState
                            description={items.length
                                ? 'Nothing matches this filter right now.'
                                : `${member?.first_name || 'This member'} hasn't listed anything yet.`}
                            title="No listings to show"
                        />
                    ) : (
                        <div className="explore-grid">
                            {visible.map((item) => <ProductCard hideLister key={item.id} product={item} />)}
                        </div>
                    )}
                </section>
            </main>
            <SiteFooter />
        </div>
    );
}
