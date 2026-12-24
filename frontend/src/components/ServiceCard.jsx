import { relativeDate } from '../formatDate';
import { ratingLine, restNote, servicePay } from '../services';
import ListingCard from './ListingCard';
import { AdArt } from './ProfessionArt';

// Услуга в списке — та же строка, что у вакансии, только вместо рисунка фото работы, а сумма — цена
// первой строки прайса; чья она, сказано под заголовком.
export default function ServiceCard({ ad }) {
  const cover = ad.photos[0]?.url;
  // Оценка — рядом с ценой работы: дешевле не всегда лучше.
  const rated = ad.master?.reviews ? `Оценка ${ratingLine(ad.master)}` : '';
  return (
    <ListingCard
      to={`/ads/${ad.id}`}
      art={
        cover ? (
          <img className="profession-art service-cover" src={cover} alt="" loading="lazy" />
        ) : (
          <AdArt category={ad.category} className="profession-art service-cover" />
        )
      }
      city={ad.city}
      terms={ad.address}
      date={relativeDate(ad.bumped_at || ad.created_at)}
      favorite={{ type: 'ad', id: ad.id }}
      title={ad.title}
      detail={[restNote(ad), rated].filter(Boolean).join('. ')}
      pay={servicePay(ad)}
      flags={{ phoneOk: !!ad.phone_confirmed, imported: !!ad.is_imported }}
    />
  );
}
