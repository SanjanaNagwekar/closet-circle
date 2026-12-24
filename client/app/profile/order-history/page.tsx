'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useUser, withPageAuthRequired } from '@auth0/nextjs-auth0/client';

import { apiUrl } from '@/lib/api';
import { formatCalendarDate } from '@/lib/dates';
import EmptyState from '../../components/ui/EmptyState';
import ItemRow from '../../components/ui/ItemRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import StatusBadge from '../../components/ui/StatusBadge';
import AccountShell from '../AccountShell';

const ITEMS_PER_PAGE = 8;

interface OrderItem {
    key: string;
    title: string;
    price: number;
    image?: string;
    date: string;
}

interface OrderHistoryRecord {
    transaction_id: number;
    post_id: number;
    title: string;
    price: number | null;
    images: string[];
    purchased_date: string | null;
}

const OrderHistoryPage: React.FC = () => {
    const { user } = useUser();
    const [page, setPage] = useState(1);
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
            }))))
            .catch((error) => setLoadError(error.message))
            .finally(() => setIsLoading(false));
    }, [user]);

    const pageCount = Math.ceil(orders.length / ITEMS_PER_PAGE);
    const pagedItems = orders.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);

    return (
        <AccountShell
            active="orders"
            description={<>Things you&apos;ve bought. Rentals are under <Link href="/profile/requests">Requests</Link>.</>}
            title="Orders"
        >
            <section className="ui-panel">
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
                        description="Items you buy will appear here."
                        title="No purchases yet"
                    />
                ) : (
                    <div className="ui-list">
                        {pagedItems.map((item) => (
                            <ItemRow
                                amount={`$${item.price.toFixed(2)}`}
                                badge={<StatusBadge label="Purchased" status="completed" />}
                                details={item.date ? <p>Ordered {formatCalendarDate(item.date)}</p> : null}
                                image={item.image}
                                key={item.key}
                                title={item.title}
                            />
                        ))}
                    </div>
                )}

                {pageCount > 1 ? (
                    <div className="ui-pagination">
                        <button
                            className="ui-button ui-button--ghost ui-button--small"
                            disabled={page === 1}
                            onClick={() => setPage(page - 1)}
                            type="button"
                        >
                            Previous
                        </button>
                        <span>Page {page} of {pageCount}</span>
                        <button
                            className="ui-button ui-button--ghost ui-button--small"
                            disabled={page === pageCount}
                            onClick={() => setPage(page + 1)}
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
