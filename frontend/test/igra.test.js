// Набор тестировщиков игры — /igra (30 декабря 2026). Раньше адрес вёл на анкету Google, а игру ставили потом:
// группа, приглашение, Play Маркет. Во встроенном браузере Threads и Instagram человек не вошёл в Google, и вместо
// кнопок видел «У вас нет разрешения на доступ» и «Страница не найдена».
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FORM, IGRA_META, STEPS, TEXTS, deviceOf, hasSteps, inChrome } from '../src/igra.js';
import { landingHtml } from '../netlify/lib/landingHtml.js';
import { handle } from '../cloudflare/handle.js';

const UA = {
  threads: 'Mozilla/5.0 (Linux; Android 14; SM-A155F; wv) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36 Barcelona 400.0',
  instagram: 'Mozilla/5.0 (Linux; Android 13; Redmi) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36 Instagram 400.0 Android',
  chrome: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36',
  telegram: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36 Telegram-Android/12.1',
  webview: 'Mozilla/5.0 (Linux; Android 12; CPH2269; wv) AppleWebKit/537.36 Version/4.0 Chrome/140.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 400.0',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36',
};
const INDEX = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('узнаёт, где открыли: приложение на Android, Chrome, iPhone, компьютер', () => {
  assert.equal(deviceOf(UA.threads), 'in-app');
  assert.equal(deviceOf(UA.instagram), 'in-app');
  assert.equal(deviceOf(UA.telegram), 'in-app');
  assert.equal(deviceOf(UA.webview), 'in-app', 'любой браузер внутри приложения: в Google там не вошли');
  assert.equal(deviceOf(UA.chrome), 'android');
  assert.equal(deviceOf(UA.iphone), 'iphone');
  assert.equal(deviceOf(UA.windows), 'desktop');
});

// Владелец, 1 января 2027: «люди из Телеграма заходят с браузера Телеграма и не могут зарегистрироваться». Бот в
// Telegram подписывается, а браузер для ссылок из чатов выдаёт себя за обычный Chrome (BotWebViewContainer.java в
// исходниках Telegram): выдаёт его только объект, который он кладёт в страницу.
test('браузер внутри Telegram узнаём, хотя он называет себя обычным Chrome', () => {
  assert.equal(deviceOf(UA.chrome, { TelegramWebviewProxy: {} }), 'in-app');
  assert.equal(deviceOf(UA.chrome, {}), 'android');
  assert.equal(deviceOf(UA.iphone, { TelegramWebviewProxy: {} }), 'iphone', 'на iPhone игры нет, где бы ни открыли');
  const page = readFileSync(new URL('../src/pages/Igra.jsx', import.meta.url), 'utf8');
  assert.match(page, /deviceOf\(navigator\.userAgent, window\)/);
});

test('приложение не узнали — под шагами на Android всё равно есть «Открыть в Chrome»', () => {
  const page = readFileSync(new URL('../src/pages/Igra.jsx', import.meta.url), 'utf8');
  assert.match(page, /device === 'android' && step < 4 && \(/);
  assert.match(TEXTS.ru.chrome.stuck, /Google/);
});

test('из Threads и Instagram ссылка открывается в Chrome, а без Chrome — как обычная', () => {
  const link = inChrome('https://groups.google.com/g/bookblast-testers');
  assert.match(link, /^intent:\/\/groups\.google\.com\/g\/bookblast-testers#Intent;scheme=https;package=com\.android\.chrome;/);
  assert.match(link, /S\.browser_fallback_url=https%3A%2F%2Fgroups\.google\.com%2Fg%2Fbookblast-testers;end$/);
});

test('сначала группа, потом приглашение, потом игра; анкета — в конце', () => {
  const [group, ...rest] = STEPS.map((step) => new URL(step.url));
  assert.deepEqual(rest.map((url) => url.pathname), ['/apps/testing/com.sdvg.wordcatch', '/store/apps/details']);
  // Кто не вошёл в Google, видел в группе «У вас нет разрешения на доступ» без кнопки «Присоединиться»: из девяти
  // нажавших вступили двое (30.12.2026). Через вход кнопка есть всегда, а вошедшего Google пропускает сразу в группу.
  assert.equal(group.host, 'accounts.google.com');
  assert.equal(group.searchParams.get('continue'), 'https://groups.google.com/g/bookblast-testers');
  assert.match(FORM, /^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]{40,}\/viewform$/);
});

test('по-русски и по-кыргызски — одни и те же части, пустых нет', () => {
  const shape = (value) =>
    Array.isArray(value) ? value.map(shape) : typeof value === 'string' ? value.trim().length > 0 : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]));
  assert.deepEqual(shape(TEXTS.ky), shape(TEXTS.ru));
  assert.equal(TEXTS.ru.steps.length, STEPS.length);
  assert.equal(TEXTS.ru.left.length, STEPS.length + 1, 'после каждого шага и после анкеты — что осталось');
  assert.doesNotMatch(JSON.stringify(shape(TEXTS)), /false/);
});

test('тексты честные: работу не обещаем, оценок не просим, условие про 14 дней — сразу', () => {
  assert.match(TEXTS.ru.intro, /14 дней/);
  assert.match(TEXTS.ru.form.terms, /Работу не обещаем/);
  assert.match(TEXTS.ru.form.terms, /предоплатой не берём/);
  assert.match(TEXTS.ru.why.text, /Оценок и отзывов не просим/);
  assert.match(TEXTS.ru.form.terms, /5-й день/);
});

test('в мессенджере у ссылки своё название и своя картинка, в поиск страница не идёт', async () => {
  const html = landingHtml(INDEX, { landing: IGRA_META, url: 'https://xn--80aaac0cyed.com/igra', noindex: true });
  assert.match(html, /<title>10 дней рекламы/);
  assert.match(html, /property="og:image" content="https:\/\/xn--80aaac0cyed\.com\/og-igra\.jpg"/);
  const res = await handle(
    new Request('https://xn--80aaac0cyed.com/igra?l=ky', { headers: { 'user-agent': 'WhatsApp/2' } }),
    async () => new Response(INDEX, { headers: { 'content-type': 'text/html' } })
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  assert.match(await res.text(), /og-igra\.jpg/);
});

test('у остальных страниц картинка прежняя', () => {
  const html = landingHtml(INDEX, { landing: { title: 'Т', h1: 'Т', description: 'О', intro: 'В', kind: 'vacancies' }, url: 'https://x/' });
  assert.match(html, /property="og:image" content="https:\/\/xn--80aaac0cyed\.com\/og-image\.jpg"/);
});

// 30.12.2026 вторую кнопку не нажал никто: вернувшийся из группы видел ту же страницу с начала и не знал, что дальше.
test('видна одна кнопка — та, что сейчас нужна; вернувшемуся сразу говорим, сколько осталось', () => {
  const page = readFileSync(new URL('../src/pages/Igra.jsx', import.meta.url), 'utf8');
  assert.match(page, /step === seen \+ 1/);
  assert.match(page, /t\.left\[seen - 1\]/);
  assert.match(page, /target: '_blank'/, 'страница остаётся открытой, пока человек у Google');
  assert.match(page, /\{t\.form\.terms\}/, 'условия видны с первого шага, а не после установки');
});

test('на iPhone и внутри приложений шагов нет: там они не сработают', () => {
  assert.deepEqual(['android', 'desktop', 'iphone', 'in-app'].map(hasSteps), [true, true, false, false]);
});

// «Чтобы люди видели, когда заходят на сайт, что есть такая акция» (владелец, 30 декабря 2026).
test('акция видна на главной, в «Вакансиях дня» и под открытой вакансией', () => {
  const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  for (const page of ['pages/Home.jsx', 'pages/Day.jsx', 'pages/VacancyDetail.jsx']) assert.match(read(page), /<IgraPromo \/>/, page);
  assert.match(read('pages/VacancyDetail.jsx'), /!closed && <IgraPromo \/>/, 'под закрытой — сразу похожие вакансии');
  const promo = read('components/IgraPromo.jsx');
  assert.match(promo, /to="\/igra"/);
  assert.match(promo, /10 дней рекламы бесплатно/);
  assert.match(promo, /Android[^<]*14 дней/, 'условие видно сразу, а не после нажатия');
});
