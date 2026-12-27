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

test('/dm: состояние, счёт за день и одна кнопка — включить или выключить', () => {
  const base = { configured: true, on: true, access: 'ok', answered: 12, handoff: 2, model: 3 };
  const on = view.status(base);
  assert.match(on.text, /включён/);
  assert.match(on.text, /ответил 12.*передал вам 2.*с ИИ 3/);
  assert.equal(on.button.callback_data, 'igdm:off');
  const off = view.status({ ...base, on: false });
  assert.match(off.text, /выключен/);
  assert.equal(off.button.callback_data, 'igdm:on');
  assert.match(view.status({ ...base, access: 'denied' }).text, /не пускает/);
  assert.equal(view.status({ ...base, configured: false }).button, null);
});
