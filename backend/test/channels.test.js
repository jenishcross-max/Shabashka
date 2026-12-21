// Строки «мы есть в WhatsApp и Telegram» (см. src/social/channels.js): в Threads —
// со ссылкой у каждого шестого поста, в Instagram — у каждого второго ролика.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.WA_CHANNEL = 'https://whatsapp.com/channel/0029VbDkFgd90x2sGL6f6m0p';
delete process.env.TELEGRAM_GROUP_URL;
delete process.env.CHANNELS_EVERY;
const channels = require('../src/social/channels');

test('Threads: у каждого шестого поста, WhatsApp и Telegram по очереди, со ссылками', () => {
  const got = Array.from({ length: 12 }, () => channels.next());
  assert.deepEqual(
    got.map(Boolean),
    [false, false, false, false, false, true, false, false, false, false, false, true]
  );
  assert.match(got[5], /WhatsApp.*https:\/\/whatsapp\.com\/channel\/0029VbDkFgd90x2sGL6f6m0p$/);
  assert.match(got[11], /Telegram.*t\.me\/Shabashkacom$/);
});

test('Instagram: у каждого второго ролика — про каналы, ссылки в шапке профиля', () => {
  assert.equal(channels.instagram(), '');
  assert.match(channels.instagram(), /WhatsApp.*Telegram.*в шапке профиля/);
  assert.equal(channels.instagram(), '');
});

// Владелец, 18.12.2026: «пусть в Threads и в Instagram знают, что у нас есть WhatsApp-группа».
// Ссылки в подписи Instagram не нажимаются, поэтому адрес — короткий, чтобы набрать.
test('Instagram: WhatsApp-группа и каналы — через один, адрес группы можно набрать', () => {
  const all = channels.create({ waChannel: process.env.WA_CHANNEL, telegram: 't.me/Shabashkacom', every: 6 });
  const lines = Array.from({ length: 8 }, () => all.instagram('шабашка.com/vacancies/12'));
  assert.deepEqual(lines.map(Boolean), [false, true, false, true, false, true, false, true]);
  assert.match(lines[1], /WhatsApp-групп.* шабашка\.com\/chat$/, 'группа — первой: счёт с нуля после каждого перезапуска');
  assert.match(lines[3], /WhatsApp-канале.*в шапке профиля/);
  assert.equal(lines[5], lines[1]);
});

test('без WhatsApp-канала — только Telegram; без обоих и с off — строк нет', () => {
  const tgOnly = channels.create({ waChannel: '', telegram: 't.me/Shabashkacom', every: 1 });
  assert.match(tgOnly.next(), /Telegram/);
  assert.match(tgOnly.next(), /Telegram/);
  tgOnly.instagram();
  assert.doesNotMatch(tgOnly.instagram(), /WhatsApp/);

  const none = channels.create({ waChannel: '', telegram: 'off', every: 1 });
  assert.equal(none.next(), '');
  assert.equal(none.instagram() + none.instagram(), '');

  const off = channels.create({ waChannel: process.env.WA_CHANNEL, telegram: '', every: 'off' });
  assert.equal(off.next(), '');
});

// Ссылка на канал в посте — через шабашка.com/w (адрес сайта — из ссылки поста):
// переход посчитается в сводке, как переходы в группу по /g.
test('Threads: ссылка на WhatsApp-канал — через сайт, со счётчиком', () => {
  const both = channels.create({ waChannel: process.env.WA_CHANNEL, telegram: 't.me/Shabashkacom', every: 1 });
  const lines = Array.from({ length: 4 }, () => both.next('шабашка.com/vacancies/12')).join('\n');
  assert.match(lines, /WhatsApp-канале: шабашка\.com\/w\n/);
  assert.match(lines, /Telegram.*t\.me\/Shabashkacom$/);
});

// Группа для общения (владелец, 17.12.2026). С 18.12.2026 — первой и через раз: счёт начинается
// заново после каждого перезапуска, и до третьей строки доходило редко. Ссылку даёт бот — прямую:
// адрес через шабашка.com в Threads не нажимается, и люди писали, что не могут зайти (22.12.2026).
test('Threads: WhatsApp-группа — первой и каждым вторым зовом, ссылка нажимается', () => {
  const all = channels.create({ waChannel: process.env.WA_CHANNEL, telegram: 't.me/Shabashkacom', every: 1 });
  const lines = Array.from({ length: 5 }, () => all.next('шабашка.com/vacancies/12', 'chat.whatsapp.com/ABC'));
  assert.match(lines[0], /WhatsApp-групп.*: chat\.whatsapp\.com\/ABC$/);
  assert.equal(lines[2], lines[0]);
  assert.match(lines[1], /WhatsApp-канале/);
  assert.match(lines[3], /Telegram-группе/);
  assert.equal(lines[4], lines[0]);
});

test('Threads: группы нет — зовём только в канал и в Telegram', () => {
  const all = channels.create({ waChannel: process.env.WA_CHANNEL, telegram: 't.me/Shabashkacom', every: 1 });
  const lines = Array.from({ length: 4 }, () => all.next('шабашка.com/vacancies/12'));
  assert.ok(lines.every(Boolean));
  assert.doesNotMatch(lines.join('\n'), /WhatsApp-групп/);
});
