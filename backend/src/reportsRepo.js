const crypto = require('crypto');
const db = require('./db');
const adsRepo = require('./adsRepo');
const moderation = require('./moderation');
const tasksRepo = require('./tasksRepo');
const { invalidate } = require('./cache');
const { jwtSecret } = require('./middleware/auth');
const { closedOnSite } = require('./staleListings');
const messages = require('./telegram/reports');
const blocklist = require('./telegram/blocklist');
const { normalizePhone } = require('./phone');

// Причину обрезаем, а не отклоняем: человек, которого обманули, пишет длинно, и
// терять его жалобу из-за лимита было бы худшим из возможных ответов.
const MAX_REASON = 1000;

// На что жалуются (владелец, 23 декабря 2026: «это их номер, уже давно нашли работников»). Те же ключи
// показывает frontend/src/reportKinds.js — следит test/report-kinds.test.js.
//   own   — говорит хозяин номера: объявление из чата закрываем сразу;
//   crowd — говорит позвонивший: закрываем, когда то же сказал ещё один человек;
//   прочее решает админ кнопкой в боте или в админке.
const KINDS = {
  mine: { label: 'Это мой номер, а объявление не моё', own: true, crowd: true },
  filled: { label: 'Объявление моё, работника уже нашли', own: true, crowd: true },
  taken: { label: 'Место уже занято', crowd: true },
  wrong: { label: 'Номер неправильный или не отвечает', crowd: true },
  scam: { label: 'Просят деньги вперёд или обманывают' },
  other: { label: 'Другое', needsText: true },
};
const kindOf = (value) => (typeof value === 'string' && Object.hasOwn(KINDS, value) ? value : null);

// Хозяин ли это номера, сайт не знает, поэтому чужими руками список не опустошить: больше трёх
// объявлений в сутки один человек сам не снимет, а каждое снятое админ возвращает одной кнопкой.
const OWN_PER_DAY = 3;
const CROWD_DAYS = 14;

// Кто жалуется: отпечаток адреса, а не сам адрес. Нужен, чтобы отличить второго человека от второго
// нажатия.
const HASH_KEY = jwtSecret();
const visitorHash = (ip) =>
  ip ? crypto.createHmac('sha256', HASH_KEY).update(`жалоба:${ip}`).digest('hex').slice(0, 24) : null;

// { kind, reason } из тела запроса или null, если жаловаться не на что. Старая вкладка шлёт одну причину.
function parse(body) {
  const { kind: rawKind, reason } = body || {};
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (rawKind === undefined) return text ? { kind: null, text } : null;
  const kind = kindOf(rawKind);
  if (!kind || (KINDS[kind].needsText && !text)) return null;
  if (KINDS[kind].needsText) return { kind, text };
  return { kind, text: text ? `${KINDS[kind].label}: ${text}` : KINDS[kind].label };
}

// Можно ли снять без админа: только взятое из чатов, не закреплённое, не платная реклама и не то, что
// админ уже один раз вернул.
async function selfClosing(type, snap) {
  if (!['vacancy', 'order'].includes(type) || snap.status !== 'open' || !snap.is_imported || snap.pinned) return false;
  const { rows } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM imported_listings WHERE ${type}_id = $2 AND is_ad) AS paid,
            (SELECT action FROM moderation_log
              WHERE listing_type = $1 AND listing_id = $2 AND action IN ('closed', 'hidden', 'reopened')
              ORDER BY id DESC LIMIT 1) AS last`,
    [type, snap.id]
  );
  return !rows[0].paid && rows[0].last !== 'reopened';
}

async function enough(type, id, kind, visitor) {
  if (!visitor) return false;
  if (KINDS[kind].own) {
    const { rows } = await db.query(
      `SELECT COUNT(DISTINCT (listing_type, listing_id))::int AS n FROM reports
        WHERE visitor = $1 AND kind = ANY($2) AND created_at > NOW() - INTERVAL '1 day'`,
      [visitor, Object.keys(KINDS).filter((key) => KINDS[key].own)]
    );
    if (rows[0].n <= OWN_PER_DAY) return true;
  }
  const { rows } = await db.query(
    `SELECT COUNT(DISTINCT visitor)::int AS n FROM reports
      WHERE listing_type = $1 AND listing_id = $2 AND kind = ANY($3) AND resolved = 0
        AND created_at > NOW() - make_interval(days => $4)`,
    [type, id, Object.keys(KINDS).filter((key) => KINDS[key].crowd), CROWD_DAYS]
  );
  return rows[0].n >= 2;
}

async function block(rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return;
  await blocklist
    .add([phone], 'хозяин номера: объявления не давал')
    .catch((err) => console.error('[жалобы] номер не в чёрном списке:', err.message));
}

// Жалоба вместе со снимком объявления. Снимок здесь, а не только в журнале
// модерации: пока жалобу разбирают, автор успевает поправить текст или снять
// объявление, и без копии непонятно, на что вообще жаловались.
// Возвращает null, если объявления уже нет, иначе { id, closed } — закрыли ли его сразу.
async function create({ listingType, listingId, reason, kind = null, ip = null }) {
  const snap = await moderation.snapshot(listingType, listingId);
  if (!snap) return null;

  const text = String(reason).trim().slice(0, MAX_REASON);
  const visitor = visitorHash(ip);
  // Тот же человек о том же ещё раз: ответить надо, а писать админу второй раз — нет.
  if (visitor && kind) {
    const { rows } = await db.query(
      `SELECT id FROM reports WHERE listing_type = $1 AND listing_id = $2 AND visitor = $3 AND kind = $4 AND resolved = 0 LIMIT 1`,
      [listingType, snap.id, visitor, kind]
    );
    if (rows.length) return { id: rows[0].id, closed: false };
  }
  const { rows } = await db.query(
    `INSERT INTO reports (listing_type, listing_id, reason, snapshot, kind, visitor)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [listingType, snap.id, text, snap, kind, visitor]
  );
  const { id } = rows[0];

  let closed = false;
  if (kind && KINDS[kind].crowd && (await selfClosing(listingType, snap)) && (await enough(listingType, snap.id, kind, visitor))) {
    closed = Boolean(
      await moderation.closeWithLog({ listingType, listingId: snap.id, actor: 'bot', reason: `жалоба: ${text}`.slice(0, 300) })
    );
    if (closed) {
      await db.query('UPDATE reports SET resolved = 1 WHERE listing_type = $1 AND listing_id = $2', [listingType, snap.id]);
      invalidate('home:');
      closedOnSite(listingType, snap.id);
      // Хозяин номера объявления не давал: завтра тот же пост пришёл бы из группы снова, и звонки тоже.
      if (kind === 'mine') await block(snap.whatsapp_phone);
    }
  }

  // Намеренно без await: жалоба уже в базе, и ответ жалобщику не должен ждать,
  // пока Telegram примет сообщение.
  messages.tell({ id, listingType, snap, text, kind, closed }).catch(() => {});
  return { id, closed };
}

// Решение админа: hide — убрать объявление, dismiss — жалоба зря. Из админки и кнопкой в боте. В обоих
// случаях пишем в журнал модерации: важно не только то, что нарушение убрали, но и то, что жалобу
// вообще разобрали и когда. null — такой жалобы нет, false — её уже решили.
async function resolve(reportId, action, actor) {
  const { rows } = await db.query('SELECT * FROM reports WHERE id = $1', [reportId]);
  const report = rows[0];
  if (!report) return null;
  if (report.resolved) return false;
  const { listing_type: type, listing_id: listingId } = report;

  if (action === 'hide') {
    // Заказ, вакансию и задачу биржи закрываем, записку на доске скрываем,
    // отклик и объявление снимаем статусом: удалять нельзя — на объявление
    // есть жалоба, и оно само себе доказательство. Снятое объявление автор
    // открыть снова не может, в отличие от закрытого им самим.
    if (type === 'board') {
      await db.query('UPDATE board_posts SET hidden = TRUE WHERE id = $1', [listingId]);
    } else if (type === 'ad') {
      await adsRepo.removeByModerator(listingId);
    } else if (type === 'task') {
      await tasksRepo.closeTask(listingId);
    } else if (type === 'offer') {
      await tasksRepo.removeOffer(listingId);
    } else {
      // Снова открыть его автор не сможет: действие «hidden» ниже видит moderation.hiddenByAdmin.
      await db.query(`UPDATE ${type === 'vacancy' ? 'vacancies' : 'orders'} SET status = 'closed' WHERE id = $1`, [listingId]);
      await closedOnSite(type, listingId);
    }
    invalidate('home:');
  }

  await moderation.log({
    listingType: type,
    listingId,
    action: action === 'hide' ? 'hidden' : 'dismissed',
    actor,
    reason: report.reason,
    // Объявления может уже не быть — тогда в журнал уходит снимок из жалобы.
    snapshot: (await moderation.snapshot(type, listingId)) || report.snapshot,
  });
  await db.query('UPDATE reports SET resolved = 1 WHERE id = $1', [report.id]);
  return true;
}

// «↩️ Вернуть»: закрылось само, а зря. Записи reopened хватает, чтобы оно больше само не закрылось.
async function reopen(reportId, actor) {
  const { rows } = await db.query('SELECT listing_type AS type, listing_id AS id, kind, snapshot FROM reports WHERE id = $1', [reportId]);
  const { type, id, kind, snapshot } = rows[0] || {};
  if (!['vacancy', 'order'].includes(type)) return false;
  const { rows: opened } = await db.query(
    `UPDATE ${type === 'vacancy' ? 'vacancies' : 'orders'} SET status = 'open' WHERE id = $1 AND status = 'closed' RETURNING id`,
    [id]
  );
  if (!opened.length) return false;
  await moderation.log({ listingType: type, listingId: id, action: 'reopened', actor, reason: 'жалоба зря' });
  const phone = kind === 'mine' && normalizePhone(snapshot && snapshot.whatsapp_phone);
  if (phone) await blocklist.remove([phone]);
  invalidate('home:');
  return true;
}

messages.use({ resolve, reopen });

module.exports = { create, parse, resolve, reopen, KINDS, MAX_REASON };
