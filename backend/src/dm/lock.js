// Одна переписка — один разбор за раз. Пока модель думает над сообщением, разговор может прийти повторно, и
// человек получил бы два ответа; а решение владельца («вернуть боту») затёрла бы запись, начатая раньше.
const locks = new Map();

function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(key, next);
  next
    .finally(() => {
      if (locks.get(key) === next) locks.delete(key);
    })
    .catch(() => {});
  return next;
}

module.exports = { withLock };
