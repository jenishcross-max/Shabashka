// Один пост сразу во все наши соцсети: Telegram-группа, WhatsApp-канал и группа, Threads, Instagram — и отчёт
// владельцу, куда вышло. Им пользуются новая услуга (serviceShare.js) и объявление (announcement.js).
const { failText } = require('../connection');
const { esc } = require('./api');

// Threads и Instagram бывают заняты часами. Дольше не ждём: перезапуск сервера повторы всё равно забудет.
const RETRIES = 2;
const RETRY_MINUTES = 30;
const NAMES = { threads: 'Threads', instagram: 'Instagram' };

const failed = (reason) => ({ posted: false, reason });
const line = ({ name, posted, reason, link }) =>
  posted ? `✅ ${name}${link ? `: ${esc(link)}` : ''}` : `❌ ${name}: ${esc(reason || 'не ответил')}`;

// title — первая строка отчёта (html). telegram — html, whatsapp — текст, picture() — JPEG для Instagram,
// inTelegram — она же и в Telegram, onlyProblems — вышло везде, значит, владельцу не пишем, threads — { text, link }: link — нажимаемая карточка под постом, caption —
// подпись в Instagram.
//
// deps — от бота: telegram(html, photo) — пост в группу, отдаёт ссылку на него, whatsapp(text) —
// [{ place, posted, reason }], social(job) — shareProduct, postLink(площадка, id), report(html), wait(ms).
async function publish({ title, telegram, whatsapp, picture, inTelegram = false, onlyProblems = false, threads, caption }, deps) {
  const chats = [];
  const image = await Promise.resolve()
    .then(picture)
    .catch((err) => {
      chats.push({ name: 'Instagram', ...failed(`карточка не нарисовалась (${err.message})`) });
      return null;
    });
  chats.unshift(
    await Promise.resolve()
      .then(() => deps.telegram(telegram, inTelegram ? image : null))
      .then(
        (link) => ({ name: 'Telegram-группа', posted: true, link }),
        (err) => ({ name: 'Telegram-группа', ...failed(failText(err)) })
      ),
    ...(await Promise.resolve()
      .then(() => deps.whatsapp(whatsapp))
      .then(
        (places) => places.map(({ place, ...result }) => ({ name: place, ...result })),
        (err) => [{ name: 'WhatsApp', ...failed(failText(err)) }]
      ))
  );

  const job = { ...threads, caption, instagramImages: image ? [image] : [] };
  let targets = ['threads', ...(image ? ['instagram'] : [])];
  const last = new Map();
  for (let attempt = 0; targets.length; attempt += 1) {
    const result = await deps.social({ ...job, targets }).catch((err) => Object.fromEntries(targets.map((name) => [name, failed(failText(err))])));
    const social = await Promise.all(
      targets.map(async (name) => ({
        name: NAMES[name],
        ...result[name],
        link: result[name].posted ? await deps.postLink(name, result[name].id).catch(() => '') : '',
      }))
    );
    targets = targets.filter((name) => !result[name].posted && !result[name].closed);
    const again = targets.length > 0 && attempt < RETRIES;
    for (const place of social) last.set(place.name, place);
    // Без лишних сообщений — один отчёт в конце и только если куда-то так и не вышло.
    const rows = onlyProblems ? [...chats, ...last.values()] : (attempt ? [] : chats).concat(social);
    if (!onlyProblems || (!again && rows.some((row) => !row.posted))) {
      await deps
        .report([title, ...rows.map(line), ...(again ? [`Попробую ещё раз через ${RETRY_MINUTES} минут.`] : [])].join('\n'))
        .catch((err) => console.error('[соцсети] отчёт о посте:', err.message));
    }
    if (!again) break;
    await deps.wait(RETRY_MINUTES * 60 * 1000);
  }
}

module.exports = { publish };
