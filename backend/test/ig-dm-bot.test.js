// Что владелец видит в боте об автоответчике Instagram (src/telegram/instagramDmView.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const view = require('../src/telegram/instagramDmView');
const buttons = ({ extra }) => (extra ? extra.reply_markup.inline_keyboard.flat() : []);
const chat = { id: 7, channel: 'instagram', peer: 'aWdfZAG1', peer_name: 'aida.kg' };

test('готов — одна кнопка «Включить»', () => {
  const out = view.message({ type: 'igReady' });
  assert.match(out.text, /по-кыргызски и по-русски/);
  assert.deepEqual(buttons(out).map((b) => b.callback_data), ['igdm:on']);
});

test('позвали человека — кто, о чём и кнопки «открыть» и «вернуть боту»', () => {
  const out = view.message({ type: 'igHandoff', chat, intent: 'ad', text: 'Жарнама <канча>?' });
  assert.match(out.text, /@aida\.kg/);
  assert.match(out.text, /реклам/i);
  assert.match(out.text, /«Жарнама &lt;канча&gt;\?»/);
  assert.doesNotMatch(out.text, /aWdfZAG1/, 'внутренний номер переписки владельцу ни к чему');
  assert.equal(buttons(out)[0].url, 'https://ig.me/m/aida.kg');
  assert.equal(buttons(out)[1].callback_data, 'dmr:7');
});

test('странное имя в ссылку не попадает', () => {
  const out = view.message({ type: 'igHandoff', chat: { ...chat, peer_name: 'a/../b?x' }, intent: 'human', text: '?' });
  assert.ok(buttons(out).every((b) => !b.url));
});

test('нет права, пусто, ответ не ушёл — у каждого своё понятное сообщение', () => {
  const texts = ['igDenied', 'igEmpty', 'igBack'].map((type) => view.message({ type, error: 'x' }).text);
  assert.match(texts[0], /прав[оа] на сообщения/);
  assert.match(texts[1], /доступ к сообщениям/i);
  assert.match(texts[2], /снова/);
  assert.match(view.message({ type: 'igSendFailed', chat, text: 'номер?', error: '<b>' }).text, /@aida\.kg.*\n.*«номер\?»/s);
  assert.equal(view.message({ type: 'чужое' }), null);
});

// Владелец, 29 декабря 2026: «нажимаю в бота, и там меню — автоответ, посмотреть, кому он написал, что он написал».
const base = { configured: true, on: true, access: 'ok', answered: 12, handoff: 2, model: 3 };
const NOW = Date.parse('2026-12-29T16:30:00Z'); // 22:30 по Бишкеку
const MIN = 60 * 1000;
const said = (from, text, ago, intent) => ({ from, text, at: NOW - ago * MIN, ...(intent ? { intent } : {}) });
const aida = {
  ...chat,
  stage: 'new',
  lang: 'ky',
  paused_until: null,
  history: [said('them', 'номерин <бериниз>', 12), said('bot', 'Номер сайтта', 11, 'number')],
};
const shop = {
  id: 8,
  channel: 'instagram',
  peer: 'aWdfZAG2',
  peer_name: 'shop',
  stage: 'handoff',
  lang: 'ru',
  paused_until: new Date(NOW + 60 * MIN),
  history: [said('them', 'Сколько стоит реклама?', 5), said('bot', 'Условия такие', 4, 'ad')],
};
const list = (extra = {}) => view.listView({ status: base, rows: [shop, aida], total: 2, waiting: 1, now: NOW, ...extra });

test('список: включён ли, счёт за день, кто спросил, что спросил и о чём бот ответил', () => {
  const out = list();
  assert.match(out.text, /Автоответчик Instagram.*включён/);
  assert.match(out.text, /ответил 12.*позвал вас 2/s);
  assert.match(out.text, /@aida\.kg/);
  assert.match(out.text, /11 мин назад/);
  assert.match(out.text, /«номерин &lt;бериниз&gt;»/);
  assert.match(out.text, /бот: где взять номер/);
  assert.match(out.text, /🙋 1\. .*@shop/);
  assert.match(out.text, /ждёт вас/);
  assert.doesNotMatch(out.text, /aWdfZAG/, 'внутренний номер переписки владельцу ни к чему');
  const data = buttons(out).map((b) => b.callback_data);
  assert.ok(data.includes('dmc:7:a0'), 'нажал на человека — открылась переписка');
  assert.ok(data.includes('dmc:8:a0'));
  assert.ok(data.includes('dml:w:0'), 'отдельно те, кто ждёт владельца');
  assert.ok(data.includes('igdm:off'));
});

test('список: выключен — «Включить» первой кнопкой; доступа нет — сказано прямо; не подключён — без кнопки', () => {
  const off = list({ status: { ...base, on: false, answered: 0 } });
  assert.match(off.text, /выключен/);
  assert.equal(buttons(off)[0].callback_data, 'igdm:on');
  assert.match(list({ status: { ...base, access: 'denied' } }).text, /не пускает/);
  const none = view.listView({ status: { configured: false }, rows: [], total: 0, waiting: 0, now: NOW });
  assert.ok(buttons(none).every((b) => !/^igdm/.test(b.callback_data)));
});

test('список: пусто — понятно, что здесь появится; листается по шесть', () => {
  const empty = list({ rows: [], total: 0, waiting: 0 });
  assert.match(empty.text, /Пока никому не отвечал/);
  assert.ok(!buttons(empty).some((b) => /^dml/.test(b.callback_data)));
  assert.match(list({ rows: [], total: 0, waiting: 0, tab: 'w' }).text, /никто не ждёт/i);

  const middle = list({ total: 15, page: 1 });
  const data = buttons(middle).map((b) => b.callback_data);
  assert.ok(data.includes('dml:a:0') && data.includes('dml:a:2'));
  assert.match(middle.text, /7\. .*@shop/, 'номера идут дальше');
  assert.ok(data.includes('dmc:8:a1'), 'из переписки вернётся на ту же страницу');
});

test('переписка: вопросы и ответы по порядку, целиком, со временем', () => {
  const out = view.chatView({ chat: aida, back: 'a1', now: NOW });
  assert.match(out.text, /@aida\.kg/);
  assert.match(out.text, /Отвечает бот/);
  assert.match(out.text, /👤.*22:18.*номерин &lt;бериниз&gt;.*🤖.*22:19.*Номер сайтта/s);
  const all = buttons(out);
  assert.ok(all.some((b) => b.url === 'https://ig.me/m/aida.kg'));
  assert.ok(all.some((b) => b.callback_data === 'dmp:7:a1'), '«отвечу сам»');
  assert.ok(all.some((b) => b.callback_data === 'dml:a:1'), 'назад к той же странице');
});

test('переписка: ждёт владельца или ведёт он сам — видно, почему и до скольких бот молчит', () => {
  const waits = view.chatView({ chat: shop, now: NOW });
  assert.match(waits.text, /Ждёт вас.*реклам/s);
  assert.match(waits.text, /молчит до 23:30/);
  assert.ok(buttons(waits).some((b) => b.callback_data === 'dmr:8:a0'), '«вернуть боту»');
  assert.match(view.chatView({ chat: { ...shop, stage: 'owner' }, now: NOW }).text, /Отвечаете вы/);
  assert.match(view.chatView({ chat: { ...shop, stage: 'owner', paused_until: new Date(NOW - MIN) }, now: NOW }).text, /Отвечает бот/);
});

test('переписка: длинная делится на части и влезает в сообщение; голосовое названо', () => {
  const history = Array.from({ length: 40 }, (_, i) => said(i % 2 ? 'bot' : 'them', `${i}: ${'слово & '.repeat(50)}`, 400 - i, 'number'));
  history.push(said('them', '', 1));
  const seen = [];
  for (let part = 0, more = true; more; part += 1) {
    const out = view.chatView({ chat: { ...aida, history }, part, now: NOW });
    assert.ok(out.text.length <= 4096, `часть ${part}: ${out.text.length}`);
    if (!part) assert.match(out.text, /голосовое, фото или пост/);
    seen.push(...[...out.text.matchAll(/^(\d+): /gm)].map((m) => Number(m[1])));
    more = buttons(out).some((b) => b.callback_data === `dmc:7:a0:${part + 1}`);
    assert.ok(part < 40);
  }
  assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: 40 }, (_, i) => i), 'ни одна реплика не потерялась');
});

test('переписки за разные дни: стоит дата', () => {
  const history = [said('them', 'вчера', 24 * 60), said('bot', 'сегодня', 1, 'number')];
  assert.match(view.chatView({ chat: { ...aida, history }, now: NOW }).text, /28 декабря.*вчера.*29 декабря.*сегодня/s);
});

test('позвали владельца — из уведомления сразу открывается вся переписка', () => {
  const out = view.message({ type: 'igHandoff', chat, intent: 'ad', text: '?' });
  assert.ok(buttons(out).some((b) => b.callback_data === 'dmc:7:a0'));
});

// «@имя» Telegram сам делает ссылкой — на чужой телеграм-аккаунт с таким же именем (29 декабря 2026).
test('имя человека ведёт в Instagram, а не в Telegram', () => {
  const link = '<a href="https://www.instagram.com/aida.kg/">@aida.kg</a>';
  for (const out of [list(), view.chatView({ chat: aida, now: NOW }), view.message({ type: 'igHandoff', chat, intent: 'ad', text: '?' })]) {
    assert.ok(out.text.includes(link), out.text);
  }
  const odd = view.chatView({ chat: { ...aida, peer_name: 'a/../b?x' }, now: NOW });
  assert.doesNotMatch(odd.text, /href/);
});

test('в переписке видно, зачем бот позвал', () => {
  const history = [...aida.history, { from: 'bot', text: 'Передал', intent: 'human', why: 'wrong', at: NOW }];
  const out = view.chatView({ chat: { ...aida, stage: 'handoff', history }, now: NOW });
  assert.match(out.text, /Ждёт вас: в объявлении неправильный номер/);
  assert.match(view.message({ type: 'igHandoff', chat, intent: 'remove', text: '?' }).text, /не получается убрать/);
});
