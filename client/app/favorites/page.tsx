'use client';

import React, { useEffect, useState } from 'react';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import SiteFooter from '../components/SiteFooter';
import SiteHeader from '../components/SiteHeader';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import type { ListingCard } from '@/lib/listings';
import ProductCard from '../explore/ProductCard';
import { type Product, toProduct } from '../explore/marketplace';

// The signed-in member's saved listings. Un-hearting a card removes it here.
const FavoritesPage: React.FC = () => {
    const { user } = useUser();
    const { showToast } = useToast();
    const [favoriteItems, setFavoriteItems] = useState<Product[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        if (!user) return;
        setIsLoading(true);
        fetch(apiUrl('/api/profile/wishlist'))
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok || !Array.isArray(data.wishlist)) {
                    throw new Error(data.error || 'Could not load your favorites');
                }
                return data.wishlist as ListingCard[];
            })
            .then((items) => setFavoriteItems(items.map(toProduct)))
            .catch((error) => setLoadError(error.message))
            .finally(() => setIsLoading(false));
    }, [user]);

    const removeFromList = (item: Product) => {
        setFavoriteItems((current) => current.filter((entry) => entry.id !== item.id));
        showToast(`Removed ${item.title} from favorites.`, { tone: 'success' });
    };

    return (
        <div className="app-page">
            <SiteHeader />
            <main className="app-page__inner">
                <PageHeader
                    description={favoriteItems.length
                        ? `${favoriteItems.length} saved ${favoriteItems.length === 1 ? 'piece' : 'pieces'}. Tap the heart to remove one.`
                        : 'Save pieces you love and come back to them here.'}
                    eyebrow="Saved for later"
                    title="Your favorites"
                />

                {isLoading ? (
                    <div aria-busy="true" className="explore-grid" role="status">
                        <span className="ui-visually-hidden">Loading your favorites…</span>
                        {Array.from({ length: 3 }, (_, index) => (
                            <div key={index}>
                                <Skeleton className="closet-skeleton" height="auto" rounded="lg" />
                                <Skeleton height="1rem" width="65%" />
                            </div>
                        ))}
                    </div>
                ) : loadError ? (
                    <EmptyState
                        action={{ label: 'Try again', onClick: () => window.location.reload() }}
                        description={loadError}
                        title="We couldn't load your favorites"
                    />
                ) : favoriteItems.length === 0 ? (
                    <EmptyState
                        action={{ label: 'Explore listings', href: '/explore' }}
                        description="Tap the heart on any listing to save it here."
                        title="No favorites yet"
                    />
                ) : (
                    <div className="explore-grid">
                        {favoriteItems.map((item) => (
                            <ProductCard
                                initialFav
                                key={item.id}
                                onFavoriteChange={(favorite) => { if (!favorite) removeFromList(item); }}
                                product={item}
                            />
                        ))}
                    </div>
                )}
            </main>
            <SiteFooter />
        </div>
    );
};

export default withPageAuthRequired(FavoritesPage);
