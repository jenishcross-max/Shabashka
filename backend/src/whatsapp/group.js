// WhatsApp-группа для общения (владелец, 16.12.2026: «хочу добавить отдельную
// группу для общения»). В канале писать могут только админы, поэтому группа —
// отдельная, а канал и группа зовут друг в друга.
//
// Создаёт её бот со второго номера по команде /whatsapp group — или берёт готовую
// по ссылке, если второй номер в ней админ. Дальше всё само:
//  • модератор — те же правила, что в Telegram-группе (judge в
//    telegram/groupGuard.js): наркотики, казино, интим, документы, мошенники,
//    займы, сетевой найм, чужие ссылки, пересылка из чужих каналов, флуд;
//  • раз в день — тема для разговора (TOPICS);
//  • истории группы — их картинки приходят из telegram/stories.js.
//
// Запретить писать одному человеку WhatsApp не умеет, только выгнать. Владелец
// (11.12.2026) просил не банить, а запрещать писать — поэтому после наркотиков,
// казино и мошенников бот сам убирает всё, что этот человек пишет дальше, а
// админу приходит кнопка «↩️ Разрешить писать». Из группы никого не выгоняем.
//
// Правку уже вышедшего сообщения модератор не проверяет.
const feedStats = require('../telegram/feedStats');
const groupGuard = require('../telegram/groupGuard');
const { esc } = require('../telegram/api');
const { plural } = require('../telegram/format');
const { accepted } = require('./accepted');

const HOUR_MS = 60 * 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
const NAME = 'Шабашка | Общение';
const GROUP_KEY = 'wa:group';
const MUTED_KEY = 'wa:group:muted';
const DAY_KEY = 'wa:group:day';
const TURN_KEY = 'wa:group:n';
// Тема дня: час по Бишкеку и сколько ждём, если Render проспал.
const TOPIC_HOUR = 11;
const LATE_HOURS = 3;
// Чужое сообщение админ может удалить примерно двое суток.
const TOO_OLD_MS = 48 * HOUR_MS;
const ADMINS_TTL_MS = 30 * 60 * 1000;
const MUTED_MAX = 500;
const SEEN_MAX = 1000;

// Темы — по кругу. Простые вопросы, на которые легко ответить одной строкой.
// Кыргызские — черновик, их нужно проверить носителю языка.
const TOPICS = [
  '🧰 Кто сегодня свободен на подработку? Напишите, что умеете и в каком вы районе.',
  '💰 Сколько сейчас платят за день — грузчику, повару, уборщице? Напишите, сколько предлагали вам.',
  '👷 Бүгүн ким бош? Эмне иш кыла аласыз, кайсы райондосуз — жазыңыз.',
  '⚠️ Вас обманывали с работой? Расскажите, как это было, чтобы другие не попались. Без имён и номеров.',
  '🧑‍💼 Работодатели, кого ищете на этой неделе? Напишите работу, район, оплату и время.',
  '🤔 Что удобнее: оплата каждый день или раз в месяц? Почему?',
  '🎓 Кем можно устроиться без опыта? Посоветуйте тем, кто только начинает.',
  '💵 Күнүнө канча төлөп жатышат? Сизге канча сунушташты — жазыңыз.',
  '🚌 Сколько времени вы едете до работы? Согласились бы ехать дольше за зарплату побольше?',
  '🤝 Нашли работу или работника через Шабашку? Расскажите, как всё прошло.',
];

const INVITE_RE = /chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{15,})/;
const inviteUrl = (code) => `https://chat.whatsapp.com/${code}`;

const describe = (channelUrl) =>
  [
    'Общение о работе и подработке в Кыргызстане.',
    '',
    '✅ Можно: искать работу и работников, спрашивать, советоваться.',
    '🚫 Нельзя: займы, казино, сетевой найм, ссылки на чужие группы — бот это удаляет.',
    '⚠️ Не платите за «устройство на работу»: так делают только мошенники.',
    ...(channelUrl ? ['', `Вакансии каждый день — в канале: ${channelUrl}`] : []),
  ].join('\n');

// Служебное: реакции, голоса в опросах, ключи шифрования — не сообщения.
const SERVICE = new Set([
  'reactionMessage',
  'encReactionMessage',
  'protocolMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'senderKeyDistributionMessage',
  'messageContextInfo',
]);
const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'documentWithCaptionMessage',
  'groupStatusMessage',
  'groupStatusMessageV2',
];

// Само сообщение — без обёрток «исчезающее», «один просмотр» и «история группы»;
// null — служебное.
function contentOf(msg) {
  let content = msg.message;
  for (let i = 0; i < 5 && content; i += 1) {
    const wrapper = WRAPPERS.find((key) => content[key] && content[key].message);
    if (!wrapper) break;
    content = content[wrapper].message;
  }
  const keys = Object.keys(content || {}).filter((key) => content[key] && !SERVICE.has(key));
  return keys.length ? content : null;
}

function textOf(content) {
  if (content.conversation) return content.conversation;
  for (const part of Object.values(content)) {
    const text = part && (part.text || part.caption || part.name);
    if (typeof text === 'string' && text) return text;
  }
  return '';
}

// Канал, из которого переслали сообщение, — или пусто.
function forwardedFrom(content) {
  for (const part of Object.values(content)) {
    const info = part && part.contextInfo && part.contextInfo.forwardedNewsletterMessageInfo;
    if (info && info.newsletterJid) return info.newsletterJid;
  }
  return '';
}

// «996700123456:7@s.whatsapp.net» → без номера устройства.
const bare = (jid) => String(jid || '').replace(/:\d+@/, '@');
const idsOf = (p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).map(bare);

// use(fn) — выполнить fn с подключённым сокетом (channel.use), isOpen() — есть ли
// подключение сейчас, ownChannel() — id нашего канала, channelUrl — ссылка на
// него, telegramUrl() — на Telegram-группу, report(html, extra) — админам в Telegram,
// allow() — чьи ссылки t.me можно, load() — сама библиотека Baileys.
function createGroup({
  use,
  isOpen = () => true,
  ownChannel = () => '',
  channelUrl = '',
  telegramUrl = () => '',
  report = async () => {},
  allow = async () => [],
  load: loadLib = () => import('@whiskeysockets/baileys'),
}) {
  let state = null; // { jid, link }
  let muted = [];
  let loading = null;
  let creating = null;
  let admins = { ids: new Set(), until: 0 };
  let seen = new Set();
  let busy = false;

  // Группа и запреты — в базе: у Render нет диска. Не ответила база — пробуем
  // снова на следующем обращении.
  function load() {
    if (!loading) {
      loading = (async () => {
        const [group, list] = await Promise.all([feedStats.getSetting(GROUP_KEY), feedStats.getSetting(MUTED_KEY)]);
        state = group ? JSON.parse(group) : null;
        muted = list ? JSON.parse(list) : [];
      })().catch((err) => {
        loading = null;
        throw err;
      });
    }
    return loading;
  }

  async function save(next) {
    state = next;
    admins = { ids: new Set(), until: 0 };
    await feedStats.setSetting(GROUP_KEY, next ? JSON.stringify(next) : '');
  }

  async function link() {
    await load();
    return state ? state.link : '';
  }

  // Группу запоминаем сразу, до описания и ссылки: упадёт дальше — следующая
  // команда доделает эту, а не создаст вторую.
  async function create() {
    await load();
    if (state && state.link) return { link: state.link, created: false };
    if (!creating) {
      creating = use(async (sock) => {
        const created = !state;
        if (created) {
          const meta = await sock.groupCreate(NAME, []);
          await save({ jid: meta.id, link: '' });
          const soft = (what, promise) => promise.catch((err) => console.error(`[whatsapp] группа, ${what}:`, err.message));
          await soft('описание', sock.groupUpdateDescription(meta.id, describe(channelUrl)));
          // Название и описание меняют только админы.
          await soft('настройки', sock.groupSettingUpdate(meta.id, 'locked'));
        }
        await save({ ...state, link: inviteUrl(await sock.groupInviteCode(state.jid)) });
        return { link: state.link, created };
      }).finally(() => {
        creating = null;
      });
    }
    return creating;
  }

  // Готовая группа по ссылке.
  async function attach(url) {
    const found = INVITE_RE.exec(String(url || ''));
    if (!found) throw new Error('нужна ссылка-приглашение вида https://chat.whatsapp.com/…');
    await load();
    return use(async (sock) => {
      const { id } = await sock.groupGetInviteInfo(found[1]);
      const meta = await sock.groupMetadata(id).catch(() => null);
      if (!meta) throw new Error('сначала добавьте второй номер в эту группу и сделайте его админом');
      const own = new Set([sock.user && sock.user.id, sock.user && sock.user.lid].filter(Boolean).map(bare));
      const me = meta.participants.find((p) => idsOf(p).some((jid) => own.has(jid)));
      if (!me || !me.admin) throw new Error('второй номер в этой группе не админ — без этого бот не сможет убирать мусор');
      await save({ jid: id, link: inviteUrl(found[1]) });
      return { link: state.link, name: meta.subject || '' };
    });
  }

  async function off() {
    await load();
    await save(null);
  }

  // Админы группы: спрашиваем, только когда есть что удалять, и помним полчаса. Не
  // ответил WhatsApp — остаёмся с прежним списком.
  async function isAdmin(sock, author, now) {
    if (now >= admins.until) {
      try {
        const meta = await sock.groupMetadata(state.jid);
        admins = { ids: new Set(meta.participants.filter((p) => p.admin).flatMap(idsOf)), until: now + ADMINS_TTL_MS };
      } catch (err) {
        console.error('[whatsapp] админы группы:', err.message);
      }
    }
    return admins.ids.has(author);
  }

  async function judge(msg, content, author, now) {
    const text = textOf(content);
    const found = groupGuard.judge(text);
    if (found) return found;
    // Имя тоже реклама: «ЗАКЛАДКИ 24/7» пишет «всем привет».
    const byName = groupGuard.judge(msg.pushName);
    if (byName && byName.mute) return byName;
    if (content.groupInviteMessage) return { kind: 'link', mute: false };
    // Свои группа и канал — можно, остальные приглашения — нет.
    let rest = text;
    for (const own of [state.link, channelUrl].filter(Boolean)) rest = rest.split(own.replace(/^https?:\/\//, '')).join('');
    if (/whatsapp\.com\/channel\//i.test(rest)) return { kind: 'link', mute: false };
    if (/t\.me|telegram\.(me|dog)|chat\.whatsapp\.com/i.test(rest)) {
      if (groupGuard.foreignLink({ text: rest }, await allow())) return { kind: 'link', mute: false };
    }
    const from = forwardedFrom(content);
    const own = ownChannel();
    // Своего канала ещё не знаем (бот только подключился) — не гадаем.
    if (from && own && from !== own) return { kind: 'forward', mute: false };
    return groupGuard.flood(`wa:${author}`, text, now) ? { kind: 'flood', mute: false } : null;
  }

  async function moderate(sock, msg, now) {
    const { key } = msg;
    if (!key || key.remoteJid !== state.jid || key.fromMe || !key.participant) return;
    // После обрыва WhatsApp может прислать то же сообщение ещё раз — не повтор.
    if (seen.has(key.id)) return;
    if (seen.size >= SEEN_MAX) seen = new Set();
    seen.add(key.id);
    const content = contentOf(msg);
    if (!content) return;
    const at = Number(msg.messageTimestamp) * 1000 || now;
    if (now - at > TOO_OLD_MS) return;

    const author = bare(key.participant);
    const silenced = muted.includes(author);
    const verdict = silenced ? { kind: 'muted', mute: false } : await judge(msg, content, author, at);
    if (!verdict || (await isAdmin(sock, author, now))) return;

    console.log(`[whatsapp] группа: убираю сообщение — ${groupGuard.LABELS[verdict.kind] || 'автору запрещено писать'}`);
    await sock.sendMessage(state.jid, { delete: key });
    await feedStats.bump('wag.del');
    if (!verdict.mute) return;

    muted = [...muted, author].slice(-MUTED_MAX);
    await feedStats.setSetting(MUTED_KEY, JSON.stringify(muted));
    await feedStats.bump('wag.mute');
    const text = textOf(content);
    await report(
      [
        `🛡 WhatsApp-группа: ${esc(msg.pushName || 'участник')} — ${groupGuard.LABELS[verdict.kind]}. Сообщение удалил, следующие тоже буду убирать.`,
        ...(text ? [`Текст: «${esc(text.length > 300 ? `${text.slice(0, 300)}…` : text)}»`] : []),
        'Ошибка — нажмите кнопку, и он снова сможет писать.',
      ].join('\n'),
      { reply_markup: { inline_keyboard: [[{ text: '↩️ Разрешить писать', callback_data: `wg:${author}` }]] } }
    );
  }

  // События messages.upsert: notify — новое, append — пришло, пока бот спал.
  async function onMessages(sock, { messages = [] } = {}, now = Date.now()) {
    try {
      await load();
    } catch (err) {
      console.error('[whatsapp] группа не прочитана из базы:', err.message);
      return;
    }
    if (!state) return;
    for (const msg of messages) {
      // eslint-disable-next-line no-await-in-loop
      await moderate(sock, msg, now).catch((err) => console.error('[whatsapp] модератор группы:', err.message));
    }
  }

  // Кнопка «↩️ Разрешить писать». false — запрета и не было.
  async function allowAgain(author) {
    await load();
    if (!muted.includes(author)) return false;
    muted = muted.filter((jid) => jid !== author);
    await feedStats.setSetting(MUTED_KEY, JSON.stringify(muted));
    return true;
  }

  // Тема дня. День занимаем до выхода, как у рубрик: перезапуск лучше потеряет
  // тему, чем выложит её дважды. 'ok' | 'fail' или null — сейчас не время.
  async function tick(now = Date.now()) {
    if (busy) return null;
    busy = true;
    try {
      await load();
      if (!state) return null;
      const hour = new Date(now + 6 * HOUR_MS).getUTCHours();
      if (hour < TOPIC_HOUR || hour >= TOPIC_HOUR + LATE_HOURS) return null;
      if (!(await feedStats.claimSetting(DAY_KEY, feedStats.today(now)))) return null;
      const n = Number(await feedStats.getSetting(TURN_KEY)) || 0;
      // Куда ещё зайти — каждый день и Telegram-группа, и канал. Владелец, 18.12.2026: «если
      // это группа в WhatsApp — пусть даёт ссылку в Telegram».
      const places = [
        ...(telegramUrl() ? [`✈️ Наша Telegram-группа — вакансии там сразу, как выходят: ${telegramUrl()}`] : []),
        ...(channelUrl ? [`📢 Подборки вакансий — в нашем канале: ${channelUrl}`] : []),
      ];
      const text = ['*💬 Тема дня*', '', TOPICS[n % TOPICS.length], ...(places.length ? ['', ...places] : [])].join('\n');
      try {
        await use((sock) => sock.sendMessage(state.jid, { text }));
      } catch (err) {
        console.error('[whatsapp] тема дня не вышла:', err.message);
        return 'fail';
      }
      await feedStats.setSetting(TURN_KEY, n + 1);
      return 'ok';
    } finally {
      busy = false;
    }
  }

  // История группы: её сутки видят все участники. Личный статус второго номера не годится:
  // его видят только те, у кого номер в контактах. null — группы нет; не принял WhatsApp —
  // ошибка.
  //
  // origin Baileys 7.2.3 сам не ставит (поэтому не sendMessage), а нужен он или нет, видно
  // только вживую: у автора github.com/WhiskeySockets/Baileys/issues/2903 история доходит с
  // ним, наша первая, без него, 17.12.2026 не дошла.
  async function story({ image, thumbnail, width, height, caption = '' }) {
    await load();
    if (!state) return null;
    const lib = await loadLib();
    return use(async (sock) => {
      const { key, message } = await lib.generateWAMessage(
        state.jid,
        { image, caption, width, height, jpegThumbnail: thumbnail.toString('base64') },
        { userJid: sock.user.id, upload: sock.waUploadToServer, groupStatus: true }
      );
      await accepted(sock, key.id, () =>
        sock.relayMessage(state.jid, message, {
          messageId: key.id,
          groupStatus: true,
          additionalNodes: [{ tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } }],
        })
      );
      return true;
    });
  }

  // Сколько людей в группе. Не подключены — null: будить WhatsApp ради сводки
  // нельзя, при деплое это отобрало бы вход у главного экземпляра.
  async function members() {
    if (!state || !isOpen()) return null;
    try {
      const meta = await use((sock) => sock.groupMetadata(state.jid));
      return meta.size || meta.participants.length;
    } catch (err) {
      console.error('[whatsapp] участники группы:', err.message);
      return null;
    }
  }

  // Строка сводки; n(key) — счётчик дня.
  async function summaryLines(n) {
    await load();
    if (!state) return [];
    const people = await members();
    const parts = [
      ...(people ? [`${people} ${plural(people, ['участник', 'участника', 'участников'])}`] : []),
      ...(n('wag.del') ? [`удалил ${n('wag.del')}`] : []),
      ...(n('wag.mute') ? [`запретил писать ${n('wag.mute')}`] : []),
    ];
    return parts.length ? [`💬 WhatsApp-группа: ${parts.join(' · ')}`] : [];
  }

  function start() {
    const run = () => tick().catch((err) => console.error('[whatsapp] группа:', err.message));
    setInterval(run, TICK_MS).unref();
    setTimeout(run, 4 * 60 * 1000).unref();
  }

  return { start, link, create, attach, off, onMessages, allowAgain, tick, story, summaryLines };
}

module.exports = { createGroup, TOPICS };
