import { api } from '../api';
import { entrySource } from '../contact';
import { SocialGlyph } from './SocialLinks';

// Наши группы: «Шабашка | Общение» в WhatsApp и @Shabashkacom в Telegram. Показываем
// тем, кто пришёл из WhatsApp, вместо кнопки канала: канал они уже читают, а про
// группы не знают (владелец, 17 декабря 2026). Остальным группы видны внизу главной и
// в футере (SocialLinks). Переходы — через бэкенд, чтобы они были в сводке бота.
export const fromWhatsapp = () => entrySource() === 'whatsapp';

export const GROUPS_HINT =
  'В WhatsApp-группе можно спросить и посоветоваться, в Telegram-группе вакансии появляются сразу.';

export default function GroupButtons({ short = false }) {
  return (
    <>
      <a
        className="landing-subscribe landing-subscribe-wa"
        href={api.chatUrl('site')}
        target="_blank"
        rel="noopener noreferrer"
      >
        <SocialGlyph id="whatsapp" />
        {short ? 'Группа WhatsApp' : 'Наша группа в WhatsApp'}
      </a>
      <a className="landing-subscribe" href={api.groupUrl('site')} target="_blank" rel="noopener noreferrer">
        <SocialGlyph id="telegram" />
        {short ? 'Группа Telegram' : 'Наша группа в Telegram'}
      </a>
    </>
  );
}
