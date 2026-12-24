// Ссылка в Telegram-группу из постов Threads (шабашка.com/g, см. netlify.toml и
// src/social/subLine.js): бэкенд считает переход и ведёт в группу. Рядом в сводке —
// переходы в бота: так видно, что из Threads зовёт лучше (аудит 12 ноября 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { install, at } = require('./helpers/stub');

delete process.env.TELEGRAM_GROUP_URL;
process.env.WA_CHANNEL = 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p';
const bumps = [];
let chat = 'https://chat.whatsapp.com/ABC';
const requireSrc = install({
  [at('telegram/feedStats.js')]: { bump: async (key) => bumps.push(key) },
  // Ссылка на WhatsApp-группу — у бота, в базе (см. whatsapp/group.js).
  [at('whatsapp/index.js')]: { groupUrl: async () => chat },
});

let base;
let server;
test.before(async () => {
  const app = express();
  app.use('/api/go', requireSrc('routes/go.js'));
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/go`;
});
test.after(() => server.close());

const go = async (path, headers = {}) =>
  (await fetch(`${base}/${path}`, { redirect: 'manual', headers })).headers.get('location');

test('в группу — с подсчётом по источнику, роботы превью не считаются', async () => {
  assert.equal(await go('group/threads'), 'https://t.me/Shabashkacom');
  assert.equal(await go('group/kuda-to'), 'https://t.me/Shabashkacom');
  await go('group/threads', { 'user-agent': 'facebookexternalhit/1.1' });
  assert.deepEqual(bumps, ['join.click.threads', 'join.click.other']);
});

// WhatsApp-канал (22 ноября 2026, docs/plans/2026-11-22-whatsapp-instagram-growth.md):
// 58 подписчиков дали 13 откликов за день — больше, чем группа в 461 человек, а
// звали в него почти ниоткуда. Ссылка шабашка.com/w/<откуда> считает переход —
// с сайта, из шапки Instagram и Threads, из группы — и ведёт в канал.
test('в WhatsApp-канал — с подсчётом по источнику', async () => {
  bumps.length = 0;
  const channel = 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p';
  assert.equal(await go('whatsapp/site'), channel);
  assert.equal(await go('whatsapp/instagram'), channel);
  assert.equal(await go('whatsapp'), channel);
  await go('whatsapp/site', { 'user-agent': 'WhatsApp/2.23.20.0' });
  assert.deepEqual(bumps, ['wa.click.site', 'wa.click.instagram', 'wa.click.other']);
});

test('канал не задан — ведёт на главную, а не в никуда', async () => {
  const saved = process.env.WA_CHANNEL;
  process.env.WA_CHANNEL = '';
  try {
    assert.equal(await go('whatsapp/site'), '/');
  } finally {
    process.env.WA_CHANNEL = saved;
  }
});

// «Чтобы люди знали, что у нас есть Telegram-группа, WhatsApp-группа» (владелец,
// 17.12.2026): зовём в них с сайта, из Threads, из WhatsApp и из Telegram.
test('в Telegram-группу зовут и с сайта, и из WhatsApp', async () => {
  bumps.length = 0;
  await go('group/site');
  await go('group/whatsapp');
  assert.deepEqual(bumps, ['join.click.site', 'join.click.whatsapp']);
});

// «Нужен мастер» (findMaster.js): в чат с ботом, рубрика — первым сообщением. Номера ещё нет — в «Услуги».
test('к боту «Нужен мастер» — с рубрикой и подсчётом; номера нет — в «Услуги»', async () => {
  bumps.length = 0;
  const ready = async () => (await (await fetch(`${base}/master-ready`)).json()).ready;
  assert.equal(await go('master/site'), '/uslugi');
  assert.equal(await ready(), false, 'сайт про WhatsApp пока молчит');
  process.env.WA_MASTER_PHONE = '+996 700 000 010';
  try {
    assert.equal(await ready(), true);
    assert.equal(await go('master/threads'), `https://wa.me/996700000010?text=${encodeURIComponent('Нужен мастер')}`);
    assert.equal(await go('master/site?c=plumbing'), `https://wa.me/996700000010?text=${encodeURIComponent('Нужен мастер: Сантехника')}`);
    assert.equal(await go('master/site?c=putty'), `https://wa.me/996700000010?text=${encodeURIComponent('Нужен мастер: Шпаклёвка')}`);
    assert.equal(await go('master?c=constructor'), `https://wa.me/996700000010?text=${encodeURIComponent('Нужен мастер')}`);
  } finally {
    delete process.env.WA_MASTER_PHONE;
  }
  assert.deepEqual(bumps, ['master.click.site', 'master.click.threads', 'master.click.site', 'master.click.site', 'master.click.other']);
});

test('в WhatsApp-группу — с подсчётом; группы нет — в канал', async () => {
  bumps.length = 0;
  assert.equal(await go('chat/site'), 'https://chat.whatsapp.com/ABC');
  assert.equal(await go('chat/telegram'), 'https://chat.whatsapp.com/ABC');
  assert.equal(await go('chat'), 'https://chat.whatsapp.com/ABC');
  await go('chat/site', { 'user-agent': 'TelegramBot (like TwitterBot)' });
  await go('chat/instagram');
  assert.deepEqual(bumps, ['chat.click.site', 'chat.click.telegram', 'chat.click.other', 'chat.click.instagram']);
  chat = '';
  assert.equal(await go('chat/site'), 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p');
});
