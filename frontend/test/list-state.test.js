// Фильтры и страница списка живут в адресе (src/listState.js). До 6 декабря 2026
// «назад» с карточки возвращал на первую страницу без фильтров — а вакансий 88
// страниц по 8 штук (ревью, docs/research/2026-12-03-audit.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFilters, writeFilters, remember, savedList, lastList, SAVED_FOR_MS } from '../src/listState.js';

const SPEC = { q: '', city: '', category: [], students: false, sort: 'new', page: 1 };
const params = (search) => new URLSearchParams(search);

test('адрес → фильтры: чего нет — по умолчанию, мусор не ломает', () => {
  assert.deepEqual(readFilters(params(''), SPEC), SPEC);
  assert.deepEqual(readFilters(params('q=повар&category=Общепит&category=Офис&students=1&sort=salaryDesc&page=3'), SPEC), {
    q: 'повар',
    city: '',
    category: ['Общепит', 'Офис'],
    students: true,
    sort: 'salaryDesc',
    page: 3,
  });
  assert.equal(readFilters(params('page=-2'), SPEC).page, 1);
  assert.equal(readFilters(params('page=abc'), SPEC).page, 1);
});

test('фильтры → адрес: значения по умолчанию в адрес не пишем, чужие метки не трогаем', () => {
  const next = writeFilters(params('s=t&category=Офис&page=5'), SPEC, { q: 'повар', category: ['Общепит', 'Офис'] });
  assert.equal(next.get('s'), 't', 'метка Threads остаётся');
  assert.deepEqual(next.getAll('category'), ['Общепит', 'Офис']);
  assert.equal(next.get('q'), 'повар');
  assert.equal(next.get('page'), null, 'новый фильтр — снова с первой страницы');

  const paged = writeFilters(next, SPEC, { page: 2 });
  assert.equal(paged.get('page'), '2');
  assert.equal(paged.get('q'), 'повар', 'страница фильтров не сбрасывает');

  const cleared = writeFilters(paged, SPEC, { q: '', category: [], students: false, sort: 'new' });
  assert.equal(cleared.toString(), 's=t');
});

test('фильтры туда и обратно — те же', () => {
  const filters = { q: 'офис, склад', city: 'Ош', category: ['Склад и грузчики'], students: true, sort: 'salaryAsc', page: 7 };
  assert.deepEqual(readFilters(writeFilters(params(''), SPEC, filters), SPEC), filters);
});

test('список помним: «назад» и «ко всем» возвращают его с местом прокрутки', () => {
  const now = 1_000_000;
  const at = (search, state = null) => ({ pathname: '/vacancies', search, state });
  assert.equal(lastList('/vacancies'), '/vacancies', 'ещё не были в списке');
  remember(at('?page=3'), { items: [{ id: 1 }], meta: { total: 9 }, scrollY: 840 }, now);

  assert.equal(lastList('/vacancies'), '/vacancies?page=3');
  assert.equal(lastList('/orders'), '/orders', 'у заказов — свой список');

  assert.equal(savedList(at('?page=3'), 'POP', now).scrollY, 840, 'кнопка «назад» браузера');
  assert.equal(savedList(at('?page=3', { restore: true }), 'PUSH', now).scrollY, 840, 'ссылка «← Ко всем вакансиям»');
  assert.equal(savedList(at('?page=3'), 'PUSH', now), null, 'обычная ссылка — список с начала');
  assert.equal(savedList(at('?page=4'), 'POP', now), null, 'другой адрес — другой список');
  assert.equal(savedList(at('?page=3'), 'POP', now + SAVED_FOR_MS + 1), null, 'старый список загружаем заново');
});
