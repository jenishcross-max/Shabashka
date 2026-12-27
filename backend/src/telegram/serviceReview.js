// Новая услуга с сайта: карточка владельцу с «Опубликовать» и «Отклонить» (23 декабря 2026). На сайт она
// выходит только после «Опубликовать»: заказчик пускает мастера домой, и пустых карточек с чужими фото
// в разделе быть не должно. Паспорт не просим — смотрим фото работ, район и номер.
const repo = require('../adsRepo');
const masters = require('../mastersRepo');
const { invalidate } = require('../cache');
const { money } = require('../money');
const { UNIT_LABELS } = require('../serviceRules');
const { esc } = require('./api');

// Причина отказа: код в кнопке, слова — мастеру на сайт.
const REASONS = {
  photo: ['📷 Фото не его работ', 'На фото не видно ваших работ. Добавьте снимки того, что вы сделали сами.'],
  price: ['💰 Непонятная цена', 'Непонятно, за что цена. Напишите в прайсе работу и сколько она стоит: за метр, за час или за всё.'],
  text: ['✏️ Непонятно, что делает', 'Непонятно, какую работу вы делаете. Опишите её подробнее.'],
  trust: ['⛔ Похоже на обман', 'Мы не смогли убедиться, что услуга настоящая, поэтому не публикуем её.'],
};

const SHOW_MAX = 5;
const DESCRIPTION_MAX = 700;

const clip = (text) => (text.length > DESCRIPTION_MAX ? `${text.slice(0, DESCRIPTION_MAX)}…` : text);

// Второй аккаунт того же человека: номер совпал — точно он или чужой номер, имя — может, и тёзка.
const alikeLine = ({ id, name, is_master: isMaster, phone }, link) =>
  [
    phone ? `⚠️ Этот номер есть и в другом аккаунте: ${esc(name)}` : `⚠️ Есть мастер с таким именем: ${esc(name)}`,
    ...(isMaster && link ? [esc(link(id))] : []),
  ].join(', ');

function cardText(ad, { title = '🛠 <b>Новая услуга на проверке</b>', photoLinks = false, alike = [], masterLink } = {}) {
  return [
    `${title} · #${ad.id}`,
    '',
    `<b>${esc(ad.title)}</b>`,
    ...ad.prices.map((row) => `• ${esc(row.name)} — ${money(row.price)} сом ${UNIT_LABELS[row.unit]}`),
    '',
    esc(clip(ad.description)),
    '',
    `📍 ${esc([ad.city, ad.address].filter(Boolean).join(', '))}`,
    `👤 ${esc(ad.owner_name || '—')} · ${esc(ad.whatsapp_phone || 'без номера')}${ad.phone_confirmed ? ' · подтверждён в Telegram' : ''}`,
    ...(ad.owner_photo && !photoLinks ? ['🖼 Первое фото — сам мастер, его увидят все'] : []),
    ...(ad.announced_at ? [] : [ad.share_ok ? '📣 После «Опубликовать» выйдет и в соцсетях, без номера и фото' : '🔕 Только на сайт: на пост в соцсетях мастер не соглашался']),
    ...(alike.length ? ['', ...alike.map((who) => alikeLine(who, masterLink))] : []),
    ...(photoLinks ? ['', 'Фото не загрузились, вот ссылки:', ...allPhotos(ad).map(esc)] : []),
  ].join('\n');
}

const keyboard = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const button = (text, action, id, round, more = '') => ({ text, callback_data: `sr:${action}:${id}:${round}${more && `:${more}`}` });

const decideButtons = (id, round) =>
  keyboard([[button('✅ Опубликовать', 'ok', id, round), button('❌ Отклонить', 'why', id, round)]]);
const reasonButtons = (id, round) =>
  keyboard([
    ...Object.entries(REASONS).map(([code, [label]]) => [button(label, 'no', id, round, code)]),
    [button('← Назад', 'back', id, round)],
  ]);

// Лицо мастера — первым, потом работы.
const allPhotos = (ad) => [ad.owner_photo, ...ad.photos].map((photo) => photo?.url).filter(Boolean);

// Альбом и карточка каждому админу. Фото идут отдельным сообщением: у альбома в Telegram кнопок не бывает.
async function announce(ad, deps, options = {}) {
  const urls = allPhotos(ad);
  // Не нашли похожих из-за сбоя — карточка важнее.
  const alike = await masters.lookalikes(ad).catch((err) => {
    console.error(`[услуги] похожие на ${ad.id}:`, err.message);
    return [];
  });
  for (const adminId of deps.adminIds || []) {
    const shown =
      !urls.length ||
      (await deps.album(adminId, urls).then(
        () => true,
        (err) => {
          console.error(`[услуги] фото ${ad.id} → ${adminId}:`, err.message);
          return false;
        }
      ));
    await deps
      .send(adminId, cardText(ad, { ...options, photoLinks: !shown, alike, masterLink: deps.masterLink }), decideButtons(ad.id, ad.review_round))
      .catch((err) => console.error(`[услуги] карточка ${ad.id} → ${adminId}:`, err.message));
  }
}

// Забытые: карточка не дошла (бот перезапускался) или её пролистали. Сами не приходят: до 27 декабря 2026 они
// шли вслед за каждой сводкой, одна и та же — до девяти раз. Теперь в сводке строка с числом и кнопкой, а
// карточки — тому, кто её нажал.
const waiting = () => repo.waitingCount();
async function showWaiting(chatId, deps) {
  const rows = await repo.waiting(SHOW_MAX);
  for (const row of rows) {
    const withUrl = (path) => ({ path, url: deps.photoUrl(path) });
    const ad = { ...row, photos: row.photos.map(withUrl), owner_photo: row.owner_photo && withUrl(row.owner_photo) };
    await announce(ad, { ...deps, adminIds: [chatId] }, { title: '⏳ <b>Услуга ждёт вашего решения</b>' });
  }
}

// Решение не прошло: говорим, что стало с услугой, — по кнопке этого не видно.
async function whyNot(id, round) {
  const ad = await repo.get(id);
  if (!ad) return 'Мастер удалил эту услугу.';
  if (ad.review_round !== round) return 'Мастер изменил услугу после этой карточки — решайте по новой, она ниже.';
  if (await masters.phoneTaken(ad.whatsapp_phone, ad.user_id)) {
    return 'Не публикую: этот номер уже у другого мастера. Похоже, это второй аккаунт — отклоните услугу.';
  }
  const said = { open: 'Она уже на сайте.', closed: 'Мастер сам её закрыл.', rejected: 'Она уже отклонена.', removed: 'Её сняли по жалобе.' };
  return said[ad.status] || 'Не получилось, попробуйте ещё раз.';
}

// Решение — мастеру, если он подал услугу через бота (serviceForm.js): на сайт он может и не заходить.
async function tellMaster(ad, text, deps) {
  try {
    const chatId = deps.tell && (await masters.telegramOf(ad.user_id));
    if (chatId) await deps.tell(chatId, text);
  } catch (err) {
    console.error(`[услуги] мастеру про ${ad.id}:`, err.message);
  }
}

// Кнопки под карточкой. true — наша.
async function onCallback(query, deps) {
  const [scope, action, rawId, rawRound, code] = String(query.data || '').split(':');
  if (scope !== 'sr') return false;
  if (action === 'show') {
    const total = await waiting();
    const more = total > SHOW_MAX ? `Показываю ${SHOW_MAX} из ${total}. Решите их и нажмите ещё раз` : 'Показываю';
    await deps.answer(query.id, total ? more : 'Всё решено, новых услуг нет');
    await showWaiting(query.message.chat.id, deps);
    return true;
  }
  const id = Number(rawId);
  const round = Number(rawRound);
  // Прежний итог убираем: передумать можно не один раз, и строки копились бы.
  const base = esc(String(query.message.text || '').split('\n\n———\n')[0]);
  const show = (note, buttons) =>
    deps.edit(query.message.chat.id, query.message.message_id, note ? `${base}\n\n———\n${note}` : base, buttons);

  if (action === 'why') {
    await deps.answer(query.id, 'Выберите причину');
    await show('Почему не публикуем? Мастер увидит причину на сайте и сможет исправить.', reasonButtons(id, round));
    return true;
  }
  if (action === 'back') {
    await deps.answer(query.id, '');
    await show('', decideButtons(id, round));
    return true;
  }

  if (action === 'ok') {
    const ad = await repo.approve(id, round);
    await deps.answer(query.id, ad ? 'Опубликовал' : 'Не вышло');
    if (ad) {
      invalidate('home:');
      await show(`✅ На сайте: ${esc(deps.link(id))}`, keyboard([[button('❌ Снять с сайта', 'why', id, round)]]));
      // Мастер сменил фото — прежнее лицо не храним.
      if (ad.replaced_photo) await deps.forget?.([ad.replaced_photo]);
      await tellMaster(ad, `✅ Ваша услуга на сайте: ${esc(deps.link(id))}\n\nЗаказчики видят цены и могут написать вам в WhatsApp. ${ad.share_ok && !ad.announced_at ? 'Скоро расскажем о ней в наших соцсетях, без номера.\n\n' : ''}Закрыть или добавить ещё — /usluga`, deps);
      // Дальше — пост в соцсетях (serviceShare.js), а с WhatsApp-ботом и заявки, которые ждут мастера
      // (findMaster.js). Кнопка этого не ждёт: у Threads очередь до десяти минут.
      const shown = await repo.get(id);
      Promise.resolve(deps.approved?.(shown)).catch((err) => console.error(`[услуги] после «Опубликовать» ${id}:`, err.message));
    } else {
      const why = await whyNot(id, round);
      const still = (await repo.get(id))?.status === 'pending' && (await repo.get(id)).review_round === round;
      await show(`ℹ️ ${why}`, still ? keyboard([[button('❌ Отклонить', 'why', id, round)]]) : undefined);
    }
    return true;
  }
  if (action === 'no' && REASONS[code]) {
    const [, note] = REASONS[code];
    const ad = await repo.reject(id, round, note);
    await deps.answer(query.id, ad ? 'Отклонил' : 'Не вышло');
    if (ad) {
      invalidate('home:');
      // Не «Опубликовать»: под отказом такую кнопку принимали за «подтвердить отказ» (27 декабря 2026).
      await show(`❌ Отклонена, на сайте её нет. Причина, которую видит мастер: «${esc(note)}»`, keyboard([[button('↩️ Вернуть и опубликовать', 'ok', id, round)]]));
      await tellMaster(ad, `Услугу «${esc(ad.title)}» не опубликовали.\n${esc(note)}\n\nПодать заново — /usluga`, deps);
    } else await show(`ℹ️ ${await whyNot(id, round)}`);
    return true;
  }
  return false;
}

module.exports = { announce, waiting, onCallback, cardText };
