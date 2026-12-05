'use client';

import React, { useEffect, useState } from 'react';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { formatCalendarDate, rentalDayCount, todayInAppTimeZone } from '@/lib/dates';
import EmptyState from '../../components/ui/EmptyState';
import ItemRow from '../../components/ui/ItemRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import StatCard from '../../components/ui/StatCard';
import StatusBadge from '../../components/ui/StatusBadge';
import Tabs from '../../components/ui/Tabs';
import AccountShell from '../AccountShell';

type Tab = 'sold' | 'rented';

interface SaleItem {
    key: string;
    title: string;
    price: number;
    image?: string;
    date: string;
    intent: 'purchase' | 'rental';
    rentalStartDate?: string;
    rentalEndDate?: string;
    rentalStatus?: string;
}

interface SellerHistoryOrder {
    transaction_id: number;
    post_id: number;
    title: string;
    price: number;
    images?: string[];
    purchased_date: string | null;
    intent: 'purchase' | 'rental';
    rental_start_date?: string;
    rental_end_date?: string;
    rental_status?: string | null;
}

// "Rented out" lists rentals the owner approved. Pending and declined
// requests are managed on the rental dashboard instead.
const RENTED_STATUSES = new Set(['approved', 'completed']);

function rentalBadge(item: SaleItem, today: string): { status: string; label?: string } {
    if (item.rentalStatus === 'approved' && item.rentalStartDate && item.rentalEndDate) {
        if (today > item.rentalEndDate) return { status: 'return_due' };
        if (today >= item.rentalStartDate) return { status: 'active' };
        return { status: 'approved', label: 'Upcoming' };
    }
    return { status: 'completed', label: 'Returned' };
}

const rentalTotal = (item: SaleItem) => item.price * rentalDayCount(item.rentalStartDate, item.rentalEndDate);
const money = (value: number) => `$${value.toFixed(2)}`;

const SellerHistoryPage: React.FC = () => {
    const { user } = useUser();
    const today = todayInAppTimeZone();
    const [tab, setTab] = useState<Tab>('sold');
    const [items, setItems] = useState<SaleItem[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        if (!user) return;
        setIsLoading(true);
        fetch(apiUrl('/api/profile/seller-history'))
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok || !Array.isArray(data.orders)) {
                    throw new Error(data.error || 'Could not load your sales');
                }
                return data.orders as SellerHistoryOrder[];
            })
            .then((orders) => setItems(orders
                .filter((order) => order.intent === 'purchase' || RENTED_STATUSES.has(order.rental_status ?? ''))
                .map((order) => ({
                    key: `${order.transaction_id}-${order.post_id}`,
                    title: order.title,
                    price: Number(order.price ?? 0),
                    image: order.images?.[0],
                    date: order.purchased_date ? order.purchased_date.slice(0, 10) : '',
                    intent: order.intent,
                    rentalStartDate: order.rental_start_date,
                    rentalEndDate: order.rental_end_date,
                    rentalStatus: order.rental_status ?? undefined,
                }))))
            .catch((error) => setLoadError(error.message))
            .finally(() => setIsLoading(false));
    }, [user]);

    const sold = items.filter((item) => item.intent === 'purchase');
    const rented = items.filter((item) => item.intent === 'rental');
    const salesTotal = sold.reduce((sum, item) => sum + item.price, 0);
    const rentalIncome = rented.reduce((sum, item) => sum + rentalTotal(item), 0);
    const visible = tab === 'sold' ? sold : rented;

    return (
        <AccountShell
            active="sales"
            description="What you've sold and rented out, and what it earned."
            title="Sales"
        >
            <div className="ui-stats">
                <StatCard icon="tag" label="Sales" note={`${sold.length} ${sold.length === 1 ? 'item' : 'items'} sold`} value={isLoading ? '—' : money(salesTotal)} />
                <StatCard icon="calendar" label="Rental income" note={`${rented.length} approved ${rented.length === 1 ? 'rental' : 'rentals'}`} value={isLoading ? '—' : money(rentalIncome)} />
                <StatCard icon="sparkle" label="Total earned" note="Paid directly between members" value={isLoading ? '—' : money(salesTotal + rentalIncome)} />
            </div>

            <section className="ui-panel">
                <div className="ui-panel__header">
                    <Tabs
                        items={[
                            { value: 'sold', label: 'Sold', count: isLoading ? undefined : sold.length },
                            { value: 'rented', label: 'Rented out', count: isLoading ? undefined : rented.length },
                        ]}
                        label="Sale types"
                        onChange={setTab}
                        value={tab}
                    />
                </div>

                {isLoading ? (
                    <SkeletonList count={3} label="Loading your sales…" />
                ) : loadError ? (
                    <EmptyState
                        action={{ label: 'Try again', onClick: () => window.location.reload() }}
                        description={loadError}
                        title="We couldn't load your sales"
                    />
                ) : visible.length === 0 ? (
                    <EmptyState
                        action={{ label: 'Go to my closet', href: '/profile' }}
                        description={tab === 'sold'
                            ? 'When someone buys one of your listings, it will appear here.'
                            : 'Rentals you approve will appear here.'}
                        title={tab === 'sold' ? 'No sales yet' : 'Nothing rented out yet'}
                    />
                ) : (
                    <div className="ui-list">
                        {visible.map((item) => {
                            if (item.intent === 'purchase') {
                                return (
                                    <ItemRow
                                        amount={money(item.price)}
                                        badge={<StatusBadge status="sold" />}
                                        details={item.date ? <p>Sold {formatCalendarDate(item.date)}</p> : null}
                                        image={item.image}
                                        key={item.key}
                                        title={item.title}
                                    />
                                );
                            }
                            const badge = rentalBadge(item, today);
                            const days = rentalDayCount(item.rentalStartDate, item.rentalEndDate);
                            return (
                                <ItemRow
                                    amount={money(rentalTotal(item))}
                                    amountNote={`${days} days × ${money(item.price)}`}
                                    badge={<StatusBadge label={badge.label} status={badge.status} />}
                                    details={<p>{formatCalendarDate(item.rentalStartDate)} – {formatCalendarDate(item.rentalEndDate)}</p>}
                                    image={item.image}
                                    key={item.key}
                                    title={item.title}
                                />
                            );
                        })}
                    </div>
                )}
            </section>
        </AccountShell>
    );
};

export default withPageAuthRequired(SellerHistoryPage);
