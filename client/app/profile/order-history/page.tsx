'use client';

import React, { useEffect, useState } from 'react';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { formatCalendarDate, rentalDayCount, todayInAppTimeZone } from '@/lib/dates';
import EmptyState from '../../components/ui/EmptyState';
import ItemRow from '../../components/ui/ItemRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import StatusBadge from '../../components/ui/StatusBadge';
import Tabs from '../../components/ui/Tabs';
import AccountShell from '../AccountShell';

const ITEMS_PER_PAGE = 8;

type RentalStatus = 'pending' | 'approved' | 'declined' | 'cancelled' | 'completed';
type Tab = 'purchased' | 'requested' | 'approved' | 'past';

const TABS: { value: Tab; label: string; emptyTitle: string; empty: string }[] = [
    { value: 'purchased', label: 'Purchased', emptyTitle: 'No purchases yet', empty: 'Items you buy will appear here.' },
    { value: 'requested', label: 'Requested', emptyTitle: 'No open requests', empty: 'Rental requests waiting for the owner to respond will appear here.' },
    { value: 'approved', label: 'Approved', emptyTitle: 'No approved rentals', empty: 'Rentals the owner has approved will appear here.' },
    { value: 'past', label: 'Past', emptyTitle: 'Nothing here yet', empty: 'Returned, declined, and cancelled rentals will appear here.' },
];

interface OrderItem {
    key: string;
    title: string;
    price: number;
    image?: string;
    date: string;
    intent: 'purchase' | 'rental';
    rentalStatus?: RentalStatus;
    rentalStartDate?: string;
    rentalEndDate?: string;
}

interface OrderHistoryRecord {
    transaction_id: number;
    post_id: number;
    title: string;
    price: number | null;
    images: string[];
    purchased_date: string | null;
    intent: 'purchase' | 'rental';
    rental_start_date?: string;
    rental_end_date?: string;
    rental_status?: RentalStatus | null;
}

// Which tab a rental belongs in, based on the owner's decision.
function tabFor(item: OrderItem): Tab {
    if (item.intent === 'purchase') return 'purchased';
    if (item.rentalStatus === 'approved') return 'approved';
    if (item.rentalStatus === 'pending' || !item.rentalStatus) return 'requested';
    return 'past';
}

// Approved rentals also show where they are in time.
function badgeFor(item: OrderItem, today: string): { status: string; label?: string } {
    if (item.intent === 'purchase') return { status: 'completed', label: 'Purchased' };
    const status = item.rentalStatus ?? 'pending';
    if (status === 'approved' && item.rentalStartDate && item.rentalEndDate) {
        if (today > item.rentalEndDate) return { status: 'return_due' };
        if (today >= item.rentalStartDate) return { status: 'active' };
        return { status: 'approved', label: 'Upcoming' };
    }
    if (status === 'completed') return { status, label: 'Returned' };
    if (status === 'pending') return { status, label: 'Requested' };
    return { status };
}

const OrderHistoryPage: React.FC = () => {
    const { user } = useUser();
    const today = todayInAppTimeZone();
    const [tab, setTab] = useState<Tab>('purchased');
    const [pages, setPages] = useState<Record<Tab, number>>({ purchased: 1, requested: 1, approved: 1, past: 1 });
    const [orders, setOrders] = useState<OrderItem[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        if (!user) return;
        setIsLoading(true);
        setLoadError('');
        fetch(apiUrl('/api/profile/order-history/purchased'))
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok || !Array.isArray(data.orders)) {
                    throw new Error(data.error || 'Could not load your order history');
                }
                return data.orders as OrderHistoryRecord[];
            })
            .then((records) => setOrders(records.map((record) => ({
                key: `${record.transaction_id}-${record.post_id}`,
                title: record.title,
                price: Number(record.price ?? 0),
                image: record.images[0],
                date: record.purchased_date ? record.purchased_date.slice(0, 10) : '',
                intent: record.intent,
                rentalStatus: record.rental_status ?? undefined,
                rentalStartDate: record.rental_start_date,
                rentalEndDate: record.rental_end_date,
            }))))
            .catch((error) => setLoadError(error.message))
            .finally(() => setIsLoading(false));
    }, [user]);

    const byTab: Record<Tab, OrderItem[]> = { purchased: [], requested: [], approved: [], past: [] };
    for (const order of orders) byTab[tabFor(order)].push(order);

    const tabItems = byTab[tab];
    const currentPage = pages[tab];
    const pageCount = Math.ceil(tabItems.length / ITEMS_PER_PAGE);
    const pagedItems = tabItems.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);
    const tabInfo = TABS.find((entry) => entry.value === tab)!;

    const renderItem = (item: OrderItem) => {
        const badge = badgeFor(item, today);
        if (item.intent === 'purchase') {
            return (
                <ItemRow
                    amount={`$${item.price.toFixed(2)}`}
                    badge={<StatusBadge label={badge.label} status={badge.status} />}
                    details={item.date ? <p>Ordered {formatCalendarDate(item.date)}</p> : null}
                    image={item.image}
                    key={item.key}
                    title={item.title}
                />
            );
        }
        const days = rentalDayCount(item.rentalStartDate, item.rentalEndDate);
        return (
            <ItemRow
                amount={`$${(item.price * days).toFixed(2)}`}
                amountNote={`${days} days × $${item.price.toFixed(2)}`}
                badge={<StatusBadge label={badge.label} status={badge.status} />}
                details={(
                    <>
                        <p>{formatCalendarDate(item.rentalStartDate)} – {formatCalendarDate(item.rentalEndDate)}</p>
                        {item.date ? <p>Requested {formatCalendarDate(item.date)}</p> : null}
                    </>
                )}
                image={item.image}
                key={item.key}
                title={item.title}
            />
        );
    };

    return (
        <AccountShell
            active="orders"
            description="Things you've bought and rentals you've asked for."
            title="Orders"
        >
            <section className="ui-panel">
                <div className="ui-panel__header">
                    <Tabs
                        items={TABS.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                            count: isLoading ? undefined : byTab[entry.value].length,
                        }))}
                        label="Order types"
                        onChange={setTab}
                        value={tab}
                    />
                </div>

                {isLoading ? (
                    <SkeletonList count={3} label="Loading your orders…" />
                ) : loadError ? (
                    <EmptyState
                        action={{ label: 'Try again', onClick: () => window.location.reload() }}
                        description={loadError}
                        title="We couldn't load your orders"
                    />
                ) : pagedItems.length === 0 ? (
                    <EmptyState
                        action={{ label: 'Browse listings', href: '/explore' }}
                        description={tabInfo.empty}
                        title={tabInfo.emptyTitle}
                    />
                ) : (
                    <div className="ui-list">{pagedItems.map(renderItem)}</div>
                )}

                {pageCount > 1 ? (
                    <div className="ui-pagination">
                        <button
                            className="ui-button ui-button--ghost ui-button--small"
                            disabled={currentPage === 1}
                            onClick={() => setPages((current) => ({ ...current, [tab]: currentPage - 1 }))}
                            type="button"
                        >
                            Previous
                        </button>
                        <span>Page {currentPage} of {pageCount}</span>
                        <button
                            className="ui-button ui-button--ghost ui-button--small"
                            disabled={currentPage === pageCount}
                            onClick={() => setPages((current) => ({ ...current, [tab]: currentPage + 1 }))}
                            type="button"
                        >
                            Next
                        </button>
                    </div>
                ) : null}
            </section>
        </AccountShell>
    );
};

export default withPageAuthRequired(OrderHistoryPage);
