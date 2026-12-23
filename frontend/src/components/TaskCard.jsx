import { relativeDate } from '../formatDate';
import { offerWord } from '../plural';
import ListingCard from './ListingCard';

// Карточка задачи биржи — та же строка, что у заказа. Отличие — число откликов:
// по нему исполнитель понимает, стоит ли ещё предлагать цену.
export default function TaskCard({ task }) {
  return (
    <ListingCard
      to={`/tasks/${task.id}`}
      category={task.category}
      city={task.city}
      date={relativeDate(task.created_at)}
      title={task.title}
      detail={task.offers_count > 0 ? `${task.offers_count} ${offerWord(task.offers_count)}` : 'Пока без откликов'}
      pay={task.budget ? { edge: 'до', sum: Number(task.budget).toLocaleString('ru-RU'), unit: 'сом' } : { sum: '', unit: 'назовите цену' }}
      flags={{ online: task.work_format === 'online' }}
    />
  );
}
