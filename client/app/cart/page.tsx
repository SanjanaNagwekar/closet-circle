'use client';

import React, { useState, useEffect } from 'react';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { itemHref } from '@/lib/listings';
import SiteHeader from '../components/SiteHeader';
import SiteFooter from '../components/SiteFooter';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import ItemRow from '../components/ui/ItemRow';
import PageHeader from '../components/ui/PageHeader';
import { SkeletonList } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

interface Product {
    id: number;
    title: string;
    price: number;
    images: string[];
}

const money = (value: number) => `$${value.toFixed(2)}`;

const CartPage: React.FC = () => {
    const { user } = useUser();
    const { showToast } = useToast();
    const [cartItems, setCartItems] = useState<Product[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [isCheckingOut, setIsCheckingOut] = useState(false);
    const [confirmCheckout, setConfirmCheckout] = useState(false);
    const [itemToRemove, setItemToRemove] = useState<Product | null>(null);
    const [isRemoving, setIsRemoving] = useState(false);
    const subtotal = cartItems.reduce((sum, item) => sum + item.price, 0);
    const taxAmount = subtotal * 0.093;
    const shippingCost = subtotal === 0 || subtotal >= 30 ? 0 : 5.99;
    const grandTotal = subtotal + taxAmount + shippingCost;

    const handleRemoveItem = async () => {
        if (!itemToRemove) return;
        setIsRemoving(true);
        try {
            const response = await fetch(apiUrl(`/api/profile/cart/items/${itemToRemove.id}`), { method: 'DELETE' });
            if (response.ok) {
                setCartItems((prevItems) => prevItems.filter((item) => item.id !== itemToRemove.id));
                showToast(`Removed ${itemToRemove.title} from your cart.`, { tone: 'success' });
            } else {
                const data = await response.json().catch(() => ({}));
                showToast(data.error || 'Could not remove the item', { tone: 'error' });
            }
        } catch {
            showToast('Could not reach the server. Please try again.', { tone: 'error' });
        } finally {
            setIsRemoving(false);
            setItemToRemove(null);
        }
    };

    const handleCheckout = async () => {
        setIsCheckingOut(true);
        try {
            const response = await fetch(apiUrl('/api/profile/cart/checkout'), { method: 'POST' });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                showToast(data.error || 'Could not place the order', { tone: 'error' });
            } else {
                setCartItems([]);
                showToast(data.message || 'Order placed', { tone: 'success' });
            }
        } catch {
            showToast('Could not reach the server. Please try again.', { tone: 'error' });
        } finally {
            setIsCheckingOut(false);
            setConfirmCheckout(false);
        }
    };

    useEffect(() => {
        if (!user) return;
        setIsLoading(true);
        setLoadError('');
        fetch(apiUrl('/api/profile/cart'))
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Could not load your cart');
                return data;
            })
            .then((data) => setCartItems(data.cart.map((post: any) => ({
                id: post.post_id,
                title: post.title,
                price: Number(post.price),
                images: post.images,
            }))))
            .catch((error) => setLoadError(error.message))
            .finally(() => setIsLoading(false));
    }, [user]);

    return (
        <div className="app-page">
            <SiteHeader />
            <main className="app-page__inner">
                <PageHeader
                    description={cartItems.length > 0
                        ? `${cartItems.length} ${cartItems.length === 1 ? 'item' : 'items'} ready to check out.`
                        : 'Items you want to buy wait here until you check out.'}
                    eyebrow="Ready when you are"
                    title="Your cart"
                />

                {isLoading ? (
                    <SkeletonList count={2} label="Loading your cart…" />
                ) : loadError ? (
                    <EmptyState
                        action={{ label: 'Try again', onClick: () => window.location.reload() }}
                        description={loadError}
                        title="We couldn't load your cart"
                    />
                ) : cartItems.length === 0 ? (
                    <EmptyState
                        action={{ label: 'Continue shopping', href: '/explore' }}
                        description="Items you add to buy will show up here."
                        title="Your cart is empty"
                    />
                ) : (
                    <div className="two-column">
                        <div className="ui-list">
                            {cartItems.map((item) => (
                                <ItemRow
                                    actions={(
                                        <button
                                            className="ui-button ui-button--ghost ui-button--small"
                                            onClick={() => setItemToRemove(item)}
                                            type="button"
                                        >
                                            Remove
                                        </button>
                                    )}
                                    amount={money(item.price)}
                                    href={itemHref(item.id)}
                                    image={item.images?.[0]}
                                    key={item.id}
                                    title={item.title}
                                />
                            ))}
                        </div>

                        <aside className="ui-panel summary-card">
                            <h2 className="ui-panel__title">Order summary</h2>
                            <div className="summary-card__row"><span>Subtotal</span><span>{money(subtotal)}</span></div>
                            <div className="summary-card__row"><span>Tax</span><span>{money(taxAmount)}</span></div>
                            <div className="summary-card__row">
                                <span>Shipping</span>
                                <span>{subtotal === 0 || subtotal >= 30 ? 'Free' : money(shippingCost)}</span>
                            </div>
                            {subtotal > 0 && subtotal < 30 ? (
                                <p className="summary-card__note">Add {money(30 - subtotal)} more for free shipping.</p>
                            ) : null}
                            <div className="summary-card__row is-total"><span>Due today</span><span>{money(grandTotal)}</span></div>
                            <button
                                className="ui-button ui-button--primary"
                                disabled={isCheckingOut}
                                onClick={() => setConfirmCheckout(true)}
                                type="button"
                            >
                                {isCheckingOut ? 'Placing order…' : 'Place order'}
                            </button>
                        </aside>
                    </div>
                )}
            </main>
            <SiteFooter />

            <ConfirmDialog
                busy={isRemoving}
                confirmLabel="Remove"
                description={itemToRemove ? `${itemToRemove.title} will be removed from your cart.` : undefined}
                onCancel={() => setItemToRemove(null)}
                onConfirm={handleRemoveItem}
                open={itemToRemove !== null}
                title="Remove this item?"
                tone="danger"
            />
            <ConfirmDialog
                busy={isCheckingOut}
                confirmLabel="Place order"
                description={`You're buying ${cartItems.length} ${cartItems.length === 1 ? 'item' : 'items'} for ${money(grandTotal)}.`}
                onCancel={() => setConfirmCheckout(false)}
                onConfirm={handleCheckout}
                open={confirmCheckout}
                title="Place this order?"
            />
        </div>
    );
};

export default withPageAuthRequired(CartPage);
