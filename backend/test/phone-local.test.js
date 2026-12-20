// Номер, как его набирают дома: «0555 123 456» (см. localPhone в src/phone.js). Короче, чем
// +996…, — в пост Threads на 500 знаков влезают пять номеров.
const test = require('node:test');
const assert = require('node:assert/strict');

const { localPhone } = require('../src/phone');

test('кыргызский номер — с нуля и по группам', () => {
  for (const value of ['+996555123456', '996555123456', '0555123456', '555 12-34-56']) {
    assert.equal(localPhone(value), '0555 123 456', value);
  }
});

test('чужой номер — с кодом страны, пустой — пустая строка', () => {
  assert.equal(localPhone('+77051234567'), '+7 705 123 45 67');
  for (const value of ['', null, undefined]) assert.equal(localPhone(value), '');
});
