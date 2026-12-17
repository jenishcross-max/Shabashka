// Отправить в WhatsApp и дождаться, что сервер это принял.
//
// Baileys считает сообщение отправленным, как только ушли байты. 17 декабря 2026 бот так
// ответил «✅ вышла» про историю, которой в группе не было. Сервер на каждое сообщение
// отвечает узлом ack с тем же id, а при отказе — с атрибутом error.
const WAIT_MS = 30 * 1000;

// send() отправляет сообщение с этим id.
async function accepted(sock, id, send) {
  const answer = sock.waitForMessage(id, WAIT_MS);
  answer.catch(() => {}); // сорвётся сама отправка — ответа уже никто не ждёт
  await send();
  let ack;
  try {
    ack = await answer;
  } catch (err) {
    throw new Error(`WhatsApp не подтвердил: ${err.message}`);
  }
  if (ack.attrs.error) throw new Error(`WhatsApp не принял: ошибка ${ack.attrs.error}`);
}

module.exports = { accepted };
