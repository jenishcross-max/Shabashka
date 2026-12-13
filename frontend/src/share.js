// Скопировать ссылку на объявление. Во встроенных браузерах Instagram, Threads
// и Telegram буфер обмена часто запрещён: writeText бросает ошибку, и раньше
// кнопка «Поделиться» молча ничего не делала. Тогда показываем ссылку, чтобы
// её можно было скопировать руками.
export async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    window.prompt('Скопируйте ссылку', url);
    return false;
  }
}
