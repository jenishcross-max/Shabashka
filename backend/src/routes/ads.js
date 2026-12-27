const express = require('express');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { reportLimiter, adLimiter, adEditLimiter, photoLimiter, visitor } = require('../rateLimit');
const asyncHandler = require('../asyncHandler');
const reportsRepo = require('../reportsRepo');
const { invalidate } = require('../cache');
const bump = require('../bump');
const storage = require('../photoStorage');
const { withPhotoUrls, workFirst } = require('../adsView');
const { worksOf } = require('../serviceWorks');
const { forReader, forList, forBatch } = require('../closedView');
const repo = require('../adsRepo');
const masters = require('../mastersRepo');
const rules = require('../adsRules');
const service = require('../serviceRules');
const serviceEvents = require('../serviceEvents');

// Раздел «Объявления»: сдам, сниму, продам, куплю, отдам даром (правила — в
// adsRules.js, запросы — в adsRepo.js). Тот же API потом возьмёт
// Android-приложение, поэтому коды видов и рубрик — латиницей, а подписи
// живут на клиенте.
const router = express.Router();

const NOT_FOUND = { error: 'Объявление не найдено' };

function toId(raw) {
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Цена из адреса: «100 000» и «100000» одно и то же, мусор — как будто фильтра нет.
function toNumber(raw) {
  const s = String(raw ?? '').replace(/\s/g, '');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

// Объявление из адреса; null — уже ответили 404.
async function loadAd(req, res) {
  const id = toId(req.params.id);
  const ad = id && (await repo.get(id));
  if (!ad) {
    res.status(404).json(NOT_FOUND);
    return null;
  }
  return ad;
}

const refuse = (res, blocker) => res.status(blocker.status).json({ error: blocker.error });

// Файлы из хранилища убираем без ожидания: объявление уже сохранено, и сбой
// Supabase не повод отвечать автору ошибкой. Лишний файл в хранилище дешевле.
function dropPhotos(paths) {
  if (!paths.length) return;
  storage.remove(paths).catch((err) => console.error('Не удалось удалить фото объявления:', err.message));
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    // Сверху — тоже предел: page=1e18 дал бы OFFSET за пределами bigint и 500.
    const page = Math.min(10000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const limit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const { work, category, q } = { work: '', category: '', q: '', ...req.query };
    const wanted = [work, ...worksOf(q).map(({ code }) => code), category].filter(Boolean);
    const { ads, total } = await repo.list({
      kind: rules.KINDS.includes(req.query.kind) ? req.query.kind : undefined,
      category: [...rules.CATEGORIES, ...service.CATEGORIES].includes(req.query.category) ? req.query.category : undefined,
      work: String(req.query.work || ''),
      city: String(req.query.city || '').trim().slice(0, 60),
      q: String(req.query.q || '').trim().slice(0, 100),
      priceMin: toNumber(req.query.priceMin),
      priceMax: toNumber(req.query.priceMax),
      sort: req.query.sort,
      page,
      limit,
    });
    res.json({ ads: await withMasters(ads.map((ad) => withPhotoUrls(workFirst(forList(ad), wanted)))), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  })
);

// '/mine', '/batch' и '/photos' — до '/:id', иначе Express принял бы их за id.
router.get(
  '/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ ads: (await repo.mine(req.user.id)).map(withPhotoUrls) });
  })
);

// Пакетная выборка для избранного — не увеличивает счётчик просмотров.
router.get(
  '/batch',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((s) => parseInt(s, 10))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 100);
    res.json({ ads: forBatch(await repo.batch(ids), req.user).map(withPhotoUrls) });
  })
);

// Одноразовая ссылка на загрузку одного фото. Путь выбирает сервер и кладёт его
// в папку автора — по ней adsRules.js потом отличает свои фото от чужих.
router.post(
  '/photos',
  requireAuth,
  photoLimiter,
  asyncHandler(async (req, res) => {
    if (!storage.configured) {
      return res
        .status(503)
        .json({ error: 'Загрузка фото пока не настроена — подайте объявление без фото, их можно будет добавить позже' });
    }
    const path = storage.newPath(req.user.id);
    res.status(201).json({ path, upload_url: await storage.signUpload(path), url: storage.publicUrl(path) });
  })
);

// Объявление для ответа автору; ждёт проверки — заодно скажем боту (см. telegram/serviceReview.js).
async function answerWith(res, id, status = 200) {
  const ad = withPhotoUrls(await repo.get(id));
  invalidate('home:'); // свежее объявление сразу видно в блоке на главной
  if (ad.status === 'pending') serviceEvents.submitted(ad);
  res.status(status).json({ ad });
}

// К услугам — мастер: имя, фото и оценка. У объявлений из групп его нет: их публикует бот.
async function withMasters(ads) {
  const own = (ad) => ad.kind === 'service' && !ad.is_imported;
  const known = await masters.cards(ads.filter(own).map((ad) => ad.user_id));
  return ads.map((ad) => (ad.kind === 'service' ? { ...ad, master: (own(ad) && known.get(ad.user_id)) || null } : ad));
}

// Номер уже у другого мастера: один человек — один аккаунт (см. mastersRepo.js).
const PHONE_BUSY = {
  status: 409,
  error: 'Этот номер WhatsApp уже у другого мастера. Если это ваш прежний аккаунт, войдите в него',
};
const phoneBusy = (result, userId) => result.kind === 'service' && masters.phoneTaken(result.whatsapp_phone, userId);

const formOptions = (req) => ({ userId: req.user.id, needPhotos: storage.configured });

router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const ad = await loadAd(req, res);
    if (!ad) return;
    const isOwner = req.user?.id === ad.user_id;
    if (!rules.visibleTo(ad, req.user)) return res.status(404).json(NOT_FOUND);
    if (!isOwner) await repo.addView(ad.id);
    const [view] = await withMasters([withPhotoUrls(forReader(ad, req.user))]);
    res.json({ ad: view });
  })
);

router.post(
  '/',
  requireAuth,
  adLimiter,
  asyncHandler(async (req, res) => {
    const { errors, result } = rules.validateAd(req.body || {}, formOptions(req));
    if (errors.length) return res.status(400).json({ error: errors[0] });
    if (await phoneBusy(result, req.user.id)) return refuse(res, PHONE_BUSY);

    const id = await repo.create(req.user.id, result, result.kind === 'service' ? 'pending' : 'open');
    await answerWith(res, id, 201);
  })
);

router.patch(
  '/:id',
  requireAuth,
  adEditLimiter,
  asyncHandler(async (req, res) => {
    const ad = await loadAd(req, res);
    if (!ad) return;
    const blocker = rules.ownerBlocker(ad, req.user.id, 'edit');
    if (blocker) return refuse(res, blocker);

    const { errors, result } = rules.validateAd(req.body || {}, formOptions(req));
    if (errors.length) return res.status(400).json({ error: errors[0] });
    // Иначе проверку услуг обходили бы так: подать «Продам» и переделать в услугу.
    const isService = result.kind === 'service';
    if (isService !== (ad.kind === 'service')) {
      return res.status(400).json({ error: 'Услугу и обычное объявление друг в друга не переделать — подайте новое' });
    }
    if (await phoneBusy(result, req.user.id)) return refuse(res, PHONE_BUSY);
    const review = isService && service.needsReview(ad, result);
    if (!(await repo.update(ad.id, result, { review }))) {
      return res.status(409).json({ error: 'Объявление снято модератором — обновите страницу' });
    }
    dropPhotos(ad.photos.filter((path) => !result.photos.includes(path)));
    if (result.owner_photo && ad.owner_photo && ad.owner_photo !== result.owner_photo) dropPhotos([ad.owner_photo]);
    await answerWith(res, ad.id);
  })
);

// Закрыть (продано, сдано) и открыть снова. Если статус успел смениться между
// чтением и записью (вторая вкладка, модератор) — 409.
const STEPS = { close: ['open', 'closed'], reopen: ['closed', 'open'] };

for (const [action, [from, to]] of Object.entries(STEPS)) {
  router.post(
    `/:id/${action}`,
    requireAuth,
    asyncHandler(async (req, res) => {
      const ad = await loadAd(req, res);
      if (!ad) return;
      const blocker = rules.ownerBlocker(ad, req.user.id, action);
      if (blocker) return refuse(res, blocker);
      // Закрытую услугу могли переписать: без «Опубликовать» она открывается на проверку, а не на сайт.
      const unseen = action === 'reopen' && ad.kind === 'service' && !ad.approved_at && !ad.is_imported;
      if (!(await repo.setStatus(ad.id, req.user.id, from, unseen ? 'pending' : to))) {
        return res.status(409).json({ error: 'Статус объявления уже изменился — обновите страницу' });
      }
      await answerWith(res, ad.id);
    })
  );
}

// Поднять в ленте — раз в сутки, как заказы (см. bump.js).
router.post(
  '/:id/bump',
  requireAuth,
  asyncHandler(async (req, res) => {
    const ad = await loadAd(req, res);
    if (!ad) return;
    const blocker = rules.ownerBlocker(ad, req.user.id, 'bump');
    if (blocker) return refuse(res, blocker);
    const early = bump.tooSoon(ad);
    if (early) return res.status(429).json(early);

    await repo.bump(ad.id);
    invalidate('home:');
    res.json({ ad: withPhotoUrls(await repo.get(ad.id)) });
  })
);

router.delete(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const ad = await loadAd(req, res);
    if (!ad) return;
    const blocker = rules.ownerBlocker(ad, req.user.id, 'delete');
    if (blocker) return refuse(res, blocker);
    const photos = await repo.remove(ad.id, req.user.id);
    if (!photos) return res.status(404).json(NOT_FOUND);
    dropPhotos(photos);
    // Услуг у мастера не осталось — лицо больше не храним (номер и отзывы остаются, см. mastersRepo.js).
    if (ad.kind === 'service') dropPhotos(await masters.forgetIfIdle(req.user.id));
    invalidate('home:');
    res.status(204).end();
  })
);

// Жалоба — от всех и без аккаунта, как у заказов: обманывают чаще всего того,
// кто на сайте не зарегистрирован.
router.post(
  '/:id/report',
  reportLimiter,
  asyncHandler(async (req, res) => {
    const given = reportsRepo.parse(req.body);
    if (!given) return res.status(400).json({ error: 'Укажите причину жалобы' });
    const id = toId(req.params.id);
    const report =
      id && (await reportsRepo.create({ listingType: 'ad', listingId: id, kind: given.kind, reason: given.text, ip: visitor(req) }));
    if (!report) return res.status(404).json(NOT_FOUND);
    res.status(201).json({ ok: true, closed: report.closed });
  })
);

module.exports = router;
