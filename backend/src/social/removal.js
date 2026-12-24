// Удаление постов с площадок. У Threads для этого есть разрешение threads_delete у того же ключа, что
// публикует. Instagram удалять даёт только ключу Facebook (INSTAGRAM_DELETE_TOKEN, README «Ключи для
// удаления»), а публикуем мы ключом самого Instagram.
//
// Не удалили — возвращаем ссылку: в приложении это два касания. Ни один отказ не ошибка всего снятия:
// с сайта объявление к этому моменту уже убрано.
const threads = require('./threads');
const instagram = require('./instagram');

const SITES = { threads, instagram };

// Поста уже нет: убрали руками или удаление прошло, а ответ потерялся. Спрашиваем об этом ключ, которым
// пост публиковали: на ключ Facebook, который аккаунта не видит, Meta отвечает теми же словами.
const isMissing = (err) => [24, 100].includes(err && err.code) || /does not exist|cannot be loaded/i.test((err && err.message) || '');

// { removed: true } (gone — убрали до нас) либо { removed: false, link, reason, permission, noKey }.
async function removeOne(site, id, { keep = false } = {}) {
  const api = SITES[site];
  const noKey = !api.canRemove();
  let failed = null;
  if (!noKey && !keep) {
    try {
      await api.remove(id);
      return { removed: true };
    } catch (err) {
      failed = err;
    }
  }
  let link = '';
  try {
    link = await api.permalink(id);
  } catch (err) {
    if (isMissing(err)) return { removed: true, gone: true };
    failed = failed || err;
  }
  return { removed: false, link, reason: failed ? failed.message : '', permission: threads.isPermissionError(failed), noKey };
}

// Посты одного объявления. keepReel — в ролике есть чужие объявления, удалять его целиком нельзя.
async function unpublish({ threadsPostId, instagramMediaId, keepReel = false }) {
  const take = (site, id, opts) => (id && SITES[site].isConfigured() ? removeOne(site, id, opts) : null);
  const [forThreads, forInstagram] = await Promise.all([
    take('threads', threadsPostId),
    take('instagram', instagramMediaId, { keep: keepReel }),
  ]);
  return { threads: forThreads, instagram: forInstagram };
}

// Все посты рекламы: { threads: [id], instagram: [id] } → по площадке { total, gone, left: [{ link, … }] }.
// На одной площадке — по очереди: дюжина запросов разом похожа на сбой и упирается в лимиты Meta.
async function removePosts(ids) {
  const run = async (site) => {
    const list = SITES[site].isConfigured() ? ids[site] || [] : [];
    const results = [];
    for (const id of list) results.push(await removeOne(site, id));
    return { total: list.length, gone: results.filter((r) => r.gone).length, left: results.filter((r) => !r.removed) };
  };
  const [forThreads, forInstagram] = await Promise.all([run('threads'), run('instagram')]);
  return { threads: forThreads, instagram: forInstagram };
}

module.exports = { unpublish, removePosts };
