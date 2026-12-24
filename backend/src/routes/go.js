// Ссылки в наши группы и канал, чтобы в сводке было видно, откуда приходят.
//
// Telegram-группа: шабашка.com/g — из постов Threads, шабашка.com/g/<откуда> — с
// остальных мест (см. netlify.toml и social/subLine.js). Считаем переход и ведём в группу — рядом в сводке переходы
// в бота (sub.click.*): так видно, что из Threads зовёт лучше (аудит 12 ноября 2026,
// см. docs/research/2026-11-audit.md).
const express = require('express');
const feedStats = require('../telegram/feedStats');
const { BOT_UA_RE } = require('../bots');
const { inviteCode } = require('../whatsapp/channel');
const { telegramGroup } = require('../telegramGroup');
const whatsapp = require('../whatsapp');
const { GROUP_LABELS, byCode } = require('../serviceWorks');

const router = express.Router();

// Threads сам открывает ссылку, чтобы нарисовать превью, — это не переход.
function count(req, counter, sources) {
  if (BOT_UA_RE.test(req.get('user-agent') || '')) return;
  feedStats.bump(`${counter}.${sources.includes(req.params.from) ? req.params.from : 'other'}`);
}

router.get('/group/:from?', (req, res) => {
  count(req, 'join.click', ['threads', 'site', 'whatsapp']);
  res.redirect(302, telegramGroup() || '/');
});

// WhatsApp-канал: шабашка.com/w/<откуда> (см. netlify.toml). 21 ноября 2026 его
// 58 подписчиков дали 13 откликов за день — больше, чем группа в 461 человек, а
// звали в канал почти ниоткуда (docs/plans/2026-11-22-whatsapp-instagram-growth.md).
// Источник — кнопка на сайте, ссылка в шапке Instagram и Threads, кнопка в группе.
const WA_SOURCES = ['site', 'threads', 'instagram', 'telegram'];

// WA_CHANNEL — та же ссылка, по которой бот выкладывает подборки (whatsapp/channel.js).
function channelUrl() {
  const code = inviteCode(process.env.WA_CHANNEL);
  return code ? `https://whatsapp.com/channel/${code}` : '/';
}

router.get('/whatsapp/:from?', (req, res) => {
  count(req, 'wa.click', WA_SOURCES);
  res.redirect(302, channelUrl());
});

// WhatsApp-группа для общения: шабашка.com/chat/<откуда> (17 декабря 2026). Ссылку на
// неё знает бот (см. whatsapp/group.js). Группы нет или база молчит — ведём в канал.
router.get('/chat/:from?', async (req, res) => {
  count(req, 'chat.click', ['threads', 'instagram', 'site', 'telegram']);
  res.redirect(302, (await whatsapp.groupUrl()) || channelUrl());
});

// Бот «Нужен мастер» (findMaster.js): шабашка.com/master/<откуда>, с сайта — ещё и группа (?c=plumbing)
// или работа (?c=putty).
// WA_MASTER_PHONE — его номер. Пока не задан, ведём в «Услуги».
const masterPhone = () => String(process.env.WA_MASTER_PHONE || '').replace(/\D/g, '');
function masterUrl(wanted) {
  const phone = masterPhone();
  if (!phone) return '/uslugi';
  const label = byCode.get(wanted)?.label || (Object.hasOwn(GROUP_LABELS, wanted) && GROUP_LABELS[wanted]);
  return `https://wa.me/${phone}?text=${encodeURIComponent(label ? `Нужен мастер: ${label}` : 'Нужен мастер')}`;
}

// Подключён ли бот: пока нет, сайт зовёт не в WhatsApp, а к списку мастеров (components/FindMaster.jsx).
router.get('/master-ready', (_req, res) => res.json({ ready: Boolean(masterPhone()) }));

router.get('/master/:from?', (req, res) => {
  count(req, 'master.click', ['threads', 'instagram', 'site', 'telegram']);
  res.redirect(302, masterUrl(String(req.query.c || '')));
});

module.exports = router;
