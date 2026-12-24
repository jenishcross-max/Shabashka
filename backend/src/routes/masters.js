const express = require('express');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { reviewLimiter } = require('../rateLimit');
const asyncHandler = require('../asyncHandler');
const storage = require('../photoStorage');
const adsRepo = require('../adsRepo');
const { withPhotoUrls, withUrl } = require('../adsView');
const { forList } = require('../closedView');
const { CATEGORIES } = require('../serviceRules');
const { validateReview, validateReply } = require('../reviewRules');
const serviceEvents = require('../serviceEvents');
const repo = require('../mastersRepo');

// Мастера: список, страница человека с услугами и отзывами (запросы — в mastersRepo.js). Номера здесь
// нет: он на странице услуги, как у всех объявлений.
const router = express.Router();

const NOT_FOUND = { error: 'Мастер не найден' };
const PAGE = 24;

const toId = (raw) => (/^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null);

// Мастер из адреса; null — уже ответили 404.
async function loadMaster(req, res) {
  const id = toId(req.params.id);
  const master = id && (await repo.get(id));
  if (!master) res.status(404).json(NOT_FOUND);
  return master || null;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const page = Math.min(1000, Math.max(1, parseInt(req.query.page, 10) || 1));
    const { masters, total } = await repo.list({
      category: CATEGORIES.includes(req.query.category) ? req.query.category : undefined,
      work: String(req.query.work || ''),
      city: String(req.query.city || '').trim().slice(0, 60),
      q: String(req.query.q || '').trim().slice(0, 100),
      page,
      limit: PAGE,
    });
    res.json({ masters, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) });
  })
);

// '/me' — до '/:id'. Форме услуги: стоит ли уже своё фото.
router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ photo: withUrl((await repo.own(req.user.id))?.photo) });
  })
);

// Фото человек ставит сам и убирает сам: сразу и без проверки.
router.delete(
  '/me/photo',
  requireAuth,
  asyncHandler(async (req, res) => {
    const paths = await repo.dropPhoto(req.user.id);
    if (paths.length) await storage.remove(paths);
    res.status(204).end();
  })
);

router.get(
  '/:id',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const master = await loadMaster(req, res);
    if (!master) return;
    const [ads, reviews, canReview] = await Promise.all([
      adsRepo.openServices(master.id),
      repo.reviewsOf(master.id),
      repo.canReview(master.id, req.user),
    ]);
    res.json({
      master,
      ads: ads.map((ad) => withPhotoUrls(forList(ad))),
      reviews: reviews.map(({ author_id: _author, ...review }) => review),
      mine: reviews.find((review) => review.author_id === req.user?.id) || null,
      can_review: canReview,
    });
  })
);

router.put(
  '/:id/review',
  requireAuth,
  reviewLimiter,
  asyncHandler(async (req, res) => {
    const master = await loadMaster(req, res);
    if (!master) return;
    if (!(await repo.canReview(master.id, req.user))) return res.status(403).json({ error: 'Отзыв о себе оставить нельзя' });
    const given = validateReview(req.body);
    if (given.error) return res.status(400).json({ error: given.error });
    const review = await repo.saveReview(master.id, req.user.id, given);
    if (!review) return res.status(409).json({ error: 'Ваш отзыв об этом мастере сняли, новый оставить нельзя' });
    serviceEvents.reviewed(review);
    res.json({ ok: true });
  })
);

router.delete(
  '/:id/review',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = toId(req.params.id);
    if (id) await repo.deleteReview(id, req.user.id);
    res.status(204).end();
  })
);

router.put(
  '/:id/reviews/:reviewId/reply',
  requireAuth,
  reviewLimiter,
  asyncHandler(async (req, res) => {
    if (toId(req.params.id) !== req.user.id) return res.status(403).json({ error: 'Отвечать на отзывы может только сам мастер' });
    const given = validateReply(req.body);
    if (given.error) return res.status(400).json({ error: given.error });
    const reviewId = toId(req.params.reviewId);
    if (!reviewId || !(await repo.setReply(reviewId, req.user.id, given.text))) {
      return res.status(404).json({ error: 'Отзыва уже нет' });
    }
    res.json({ ok: true });
  })
);

module.exports = router;
