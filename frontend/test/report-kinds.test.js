// На что можно пожаловаться (src/reportKinds.js) — те же ключи и подписи, что у сервера
// (backend/src/reportsRepo.js): иначе жалоба молча не уйдёт, а админ прочитает не то, что нажали.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REPORT_KINDS, kindsFor, reportNote } from '../src/reportKinds.js';

const server = readFileSync(new URL('../../backend/src/reportsRepo.js', import.meta.url), 'utf8');

test('ключи и подписи — как на сервере', () => {
  const theirs = [...server.matchAll(/^ {2}(\w+): \{ label: '([^']+)'/gm)].map(([, key, label]) => [key, label]);
  assert.ok(theirs.length >= 6, 'не нашли KINDS на сервере');
  assert.deepEqual(REPORT_KINDS.map(({ key, label }) => [key, label]), theirs);
});

test('у вакансии и заказа — все причины, у остального — без «работника нашли»', () => {
  const keys = (type) => kindsFor(type).map(({ key }) => key);
  assert.deepEqual(keys('vacancy'), ['mine', 'filled', 'taken', 'wrong', 'scam', 'other']);
  assert.deepEqual(keys('order'), keys('vacancy'));
  assert.deepEqual(keys('ad'), ['mine', 'wrong', 'scam', 'other']);
  assert.deepEqual(keys('task'), ['scam', 'other']);
});

test('что будет дальше — обещаем, только когда сервер закроет сам', () => {
  const imported = { is_imported: true, pinned: false };
  assert.match(reportNote('mine', 'vacancy', imported), /закроем сразу/i);
  assert.match(reportNote('filled', 'order', imported), /закроем сразу/i);
  assert.doesNotMatch(reportNote('taken', 'vacancy', imported), /сразу/i);
  assert.doesNotMatch(reportNote('mine', 'vacancy', { is_imported: false }), /сразу/i);
  assert.doesNotMatch(reportNote('mine', 'vacancy', { is_imported: true, pinned: true }), /сразу/i);
  assert.doesNotMatch(reportNote('mine', 'ad', imported), /сразу/i);
});
