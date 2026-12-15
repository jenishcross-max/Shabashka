import { relativeDate } from '../formatDate';
import { formatBudget, JUNK_BELOW } from '../salary';
import ListingCard from './ListingCard';

export default function OrderCard({ order }) {
  return (
    <ListingCard
      to={`/orders/${order.id}`}
      category={order.category}
      city={order.city}
      date={relativeDate(order.created_at)}
      favorite={{ type: 'order', id: order.id }}
      title={order.title}
      price={formatBudget(order.budget)}
      priceMuted={!(order.budget >= JUNK_BELOW)}
      imported={!!order.is_imported}
      flags={{
        online: order.work_format === 'online',
        students: !!order.for_students,
        pinned: !!order.pinned,
        example: !!order.is_example,
      }}
    />
  );
}
