import { api } from '../api';
import { entrySource } from '../contact';
import { SocialGlyph } from './SocialLinks';

// Наши группы: «Шабашка | Общение» в WhatsApp и @Shabashkacom в Telegram. Показываем
// тем, кто пришёл из WhatsApp, вместо кнопки канала: канал они уже читают, а про
// группы не знают (владелец, 17 декабря 2026). Остальным на страницах, куда ведут посты, —
// ChatButton рядом с каналом; обе группы — внизу главной и в футере (SocialLinks). Переходы —
// через бэкенд, чтобы они были в сводке бота.
export const fromWhatsapp = () => entrySource() === 'whatsapp';

export const GROUPS_HINT =
  'В WhatsApp-группе можно спросить и посоветоваться, в Telegram-группе вакансии появляются сразу.';

// Пост в Threads и Instagram зовёт в группу, а страница показывала только канал, где писать
// нельзя: люди писали, что не могут зайти (22 декабря 2026). label — своя надпись.
export function ChatButton({ label = 'Общаться — в группе WhatsApp' }) {
  return (
    <a
      className="landing-subscribe landing-subscribe-wa"
      href={api.chatUrl('site')}
      target="_blank"
      rel="noopener noreferrer"
    >
      <SocialGlyph id="whatsapp" />
      {label}
    </a>
  );
}

export default function GroupButtons({ short = false }) {
  return (
    <>
      <ChatButton label={short ? 'Группа WhatsApp' : 'Наша группа в WhatsApp'} />
      <a className="landing-subscribe" href={api.groupUrl('site')} target="_blank" rel="noopener noreferrer">
        <SocialGlyph id="telegram" />
        {short ? 'Группа Telegram' : 'Наша группа в Telegram'}
      </a>
    </>
  );
}
